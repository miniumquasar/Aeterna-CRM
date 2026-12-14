/**
 * What is left out of app.asar (docs/06_Plan.md P4.26, GAP-TRD-26): prebuild-install, which fetches
 * the database module's binary when the module is installed, and the packages nothing else needs.
 * electron-builder packs every production package at the top of node_modules, so
 * electron-builder.yml leaves each one out by name. A name is all it goes by: a package of the same
 * name that the app does load would be left out with it. This test holds the list to
 * package-lock.json, so it can neither fall behind nor take a package the app needs.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')

const INSTALLER = 'prebuild-install'
const DATABASE_MODULE = 'better-sqlite3-multiple-ciphers'

interface LockEntry {
  dev?: boolean
  dependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}
const lock = (JSON.parse(read('package-lock.json')) as { packages: Record<string, LockEntry> }).packages

/** The package's name: what follows the last node_modules/ of its place in the lockfile. */
const nameOf = (place: string): string => place.slice(place.lastIndexOf('node_modules/') + 'node_modules/'.length)

/** Where Node finds `name` from the package at `from`: its own node_modules first, then each folder above. */
function placeOf(from: string, name: string): string | null {
  for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf('/node_modules/')))) {
    const place = `${base === '' ? '' : `${base}/`}node_modules/${name}`
    if (lock[place]) return place
    if (base === '') return null
  }
}

/** Every package the app's own dependencies reach, never going through a package named in `without`. */
function reached(without: string[] = []): Set<string> {
  const seen = new Set<string>()
  const queue = Object.keys(lock['']?.dependencies ?? {}).map((name) => `node_modules/${name}`)
  for (let place = queue.pop(); place !== undefined; place = queue.pop()) {
    if (seen.has(place) || without.includes(nameOf(place))) continue
    seen.add(place)
    const entry = lock[place]
    for (const name of Object.keys({ ...entry?.dependencies, ...entry?.optionalDependencies })) {
      const next = placeOf(place, name)
      if (next) queue.push(next)
    }
  }
  return seen
}

/** The packages electron-builder.yml leaves out whole: its `'!node_modules/<name>/**'` lines. */
function leftOut(): string[] {
  const files = /^files:\n((?:[ #].*\n|\n)+)/m.exec(read('electron-builder.yml'))?.[1] ?? ''
  return [...files.matchAll(/^\s+- '!node_modules\/([^/{}*']+)\/\*\*'$/gm)].map((m) => m[1] ?? '')
}

const sorted = (names: Iterable<string>): string[] => [...names].sort()

describe('what is left out of app.asar', () => {
  const shipped = reached()
  const kept = reached([INSTALLER])
  const onlyForInstaller = [...shipped].filter((place) => !kept.has(place))

  it('reads the production packages as the lockfile marks them', () => {
    const notDev = Object.keys(lock).filter((place) => place !== '' && lock[place]?.dev !== true)
    expect(sorted(shipped)).toEqual(sorted(notDev))
    expect(shipped.has(`node_modules/${INSTALLER}`)).toBe(true)
    expect(kept.has(`node_modules/${DATABASE_MODULE}`)).toBe(true)
  })

  it('leaves out prebuild-install and every package only it needs, each by name and no other', () => {
    expect(onlyForInstaller.length).toBeGreaterThan(1)
    expect(sorted(leftOut())).toEqual(sorted(new Set(onlyForInstaller.map(nameOf))))
    expect(new Set(leftOut()).size).toBe(leftOut().length)
  })

  it('leaves out no name that a package the app loads also goes by', () => {
    const keptNames = new Set([...kept].map(nameOf))
    expect(leftOut().filter((name) => keptNames.has(name))).toEqual([])
  })

  it('still packs everything the database module loads when the app runs', () => {
    const lib = join(ROOT, 'node_modules', DATABASE_MODULE, 'lib')
    const scripts = readdirSync(lib, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.js'))
    const loaded = new Set<string>()
    for (const script of scripts) {
      for (const m of readFileSync(join(lib, script), 'utf8').matchAll(/require\('([^'.][^']*)'\)/g)) loaded.add(m[1] ?? '')
    }
    const packages = [...loaded].filter((name) => !builtinModules.includes(name.replace(/^node:/, '')))
    expect(scripts.length).toBeGreaterThan(5)
    expect(packages).toContain('bindings')
    for (const name of packages) {
      expect(kept.has(placeOf(`node_modules/${DATABASE_MODULE}`, name) ?? '')).toBe(true)
      expect(leftOut()).not.toContain(name)
    }
  })
})
