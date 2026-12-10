#!/usr/bin/env node
/**
 * Writes the installer's SBOM (software bill of materials): a CycloneDX JSON file listing every package the
 * packaged app ships (docs/06_Plan.md P4.27, GAP-TRD-04; docs/RELEASING.md says where it goes).
 *
 *   node scripts/release/sbom.mjs <unpacked app folder> <output folder>
 *   e.g. node scripts/release/sbom.mjs release/win-unpacked release
 *        node scripts/release/sbom.mjs "release/mac-arm64/AETERNA CRM.app" release   (a Mac app, or the folder holding it)
 *
 * It writes "<product name> <version> SBOM.cdx.json" there ("AETERNA CRM 5.1.0 SBOM.cdx.json"), named as the
 * installer is ("AETERNA CRM Setup 5.1.0.exe").
 *
 * What ships, and so what is listed, each package by its name and version:
 *   - every package packed in the app's resources/app.asar, read from the archive's own index and each package's
 *     package.json there (or in app.asar.unpacked): the production dependencies, less what electron-builder.yml
 *     leaves out (P4.26);
 *   - Electron, the program the app runs in (a devDependency);
 *   - the libraries Vite bundles into out/: the devDependencies the source (src/) imports by name, Electron aside,
 *     with the packages they depend on, from package-lock.json; type packages (@types/) hold no code, so none is.
 * Each comes with npm's own record of it, from npm sbom --sbom-format cyclonedx over the whole installed tree
 * (version, purl, integrity hash, licence). npm sbom --omit dev can't make the list: its dev selector drops every
 * production package that a dev tool also depends on (119 of the 201 in the production tree on 5 Dec 2026). A
 * shipped package npm has no record of stops the script (exit 1), rather than let it write a short list.
 *
 * npm lists a package once for each place it is installed, with a dependency entry for each, so the file keeps one
 * of each (CycloneDX 1.5 allows no repeat, P4.27a): the record of a copy the app uses where npm has one, not a dev
 * tool's, and one dependency entry with everything npm's entries for it name. Every package listed ships, so each is
 * "required", whatever npm said of the copy it described ("optional" and development for what only dev tools use).
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)))

// Under Electron's own Node (as the tests run), fs treats .asar files as folders; read them as plain files.
process.noAsar = true

/**
 * An asar index entry (its header is one tree of these) and the parts of a CycloneDX file this script reads.
 * @typedef {{ files?: Record<string, AsarNode>, offset?: string, size?: number, unpacked?: boolean }} AsarNode
 * @typedef {{ 'bom-ref': string, name: string, version?: string, scope?: string, properties?: { name: string, value?: string }[] }} Component
 * @typedef {{ ref: string, dependsOn?: string[] }} Dependency
 * @typedef {{ metadata?: { component?: Record<string, unknown> }, components: Component[], dependencies?: Dependency[] }} Bom
 * @typedef {{ version?: string, dependencies?: Record<string, string>, optionalDependencies?: Record<string, string>, devDependencies?: Record<string, string> }} LockEntry
 */

/** The archive's index. @param {Buffer} asar @returns {AsarNode} */
export function asarHeader(asar) {
  return JSON.parse(asar.subarray(16, 16 + asar.readUInt32LE(12)).toString('utf8'))
}

/**
 * Where each package sits in the archive, as `node_modules/a`, `node_modules/@s/b` or `node_modules/a/node_modules/c`.
 * @param {AsarNode} header
 * @returns {string[]}
 */
export function packedPlaces(header) {
  /** @type {string[]} */ const places = []
  /** @param {AsarNode} node @param {string} prefix */
  const walk = (node, prefix) => {
    const modules = node.files?.node_modules?.files ?? {}
    for (const [name, entry] of Object.entries(modules)) {
      if (name.startsWith('.')) continue
      const scoped = name.startsWith('@') ? Object.entries(entry.files ?? {}).map(([sub, e]) => /** @type {const} */ ([`${name}/${sub}`, e])) : [/** @type {const} */ ([name, entry])]
      for (const [pkg, e] of scoped) {
        places.push(`${prefix}node_modules/${pkg}`)
        walk(e, `${prefix}node_modules/${pkg}/`)
      }
    }
  }
  walk(header, '')
  return places.sort()
}

/**
 * A file's bytes from the archive, or from app.asar.unpacked beside it when the index marks it unpacked.
 * @param {string} asarPath
 * @param {Buffer} asar
 * @param {string} filePath
 */
function readPacked(asarPath, asar, filePath) {
  /** @type {AsarNode | undefined} */
  let node = asarHeader(asar)
  for (const part of filePath.split('/')) node = node?.files?.[part]
  if (!node) throw new Error(`${filePath} is not in ${asarPath}`)
  if (node.unpacked) return readFileSync(join(`${asarPath}.unpacked`, ...filePath.split('/')))
  const start = 8 + asar.readUInt32LE(4) + Number(node.offset)
  return asar.subarray(start, start + Number(node.size))
}

/** The `name@version` of every package packed in an app.asar. @param {string} asarPath @returns {string[]} */
export function packedPackages(asarPath) {
  const asar = readFileSync(asarPath)
  return packedPlaces(asarHeader(asar)).map((place) => {
    const pkg = JSON.parse(readPacked(asarPath, asar, `${place}/package.json`).toString('utf8'))
    return `${pkg.name}@${pkg.version}`
  })
}

/** Every package name the source imports (not `import type`), from the text of its files. @param {string[]} texts */
export function importedNames(texts) {
  const names = new Set()
  const specifiers = /(?:^|[\n;])\s*(?:import|export)\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?['"]([^'"./][^'"]*)['"]|\bimport\(\s*['"]([^'"./][^'"]*)['"]\s*\)/g
  for (const text of texts) {
    for (const m of text.matchAll(specifiers)) {
      const spec = m[1] ?? m[2] ?? ''
      names.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0])
    }
  }
  return [...names].sort()
}

/**
 * The `name@version` of each devDependency the source imports (but Electron, which is the program, not bundled),
 * and of every package it depends on, as package-lock.json places them, type packages (@types/) left out.
 * @param {Record<string, LockEntry>} lock package-lock.json's `packages`
 * @param {string[]} imported
 * @returns {string[]}
 */
export function bundledPackages(lock, imported) {
  const dev = lock['']?.devDependencies ?? {}
  /** Where Node finds `name` from the package at `from`: its own node_modules first, then each folder above. @param {string} from @param {string} name */
  const placeOf = (from, name) => {
    for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf('/node_modules/')))) {
      const place = `${base === '' ? '' : `${base}/`}node_modules/${name}`
      if (lock[place]) return place
      if (base === '') return null
    }
  }
  const seen = new Set()
  const queue = imported.filter((name) => name in dev && name !== 'electron' && lock[`node_modules/${name}`]).map((name) => `node_modules/${name}`)
  for (let place = queue.pop(); place !== undefined; place = queue.pop()) {
    if (seen.has(place) || place.includes('node_modules/@types/')) continue
    seen.add(place)
    for (const name of Object.keys({ ...lock[place]?.dependencies, ...lock[place]?.optionalDependencies })) {
      const next = placeOf(place, name)
      if (next) queue.push(next)
    }
  }
  return [...seen].map((place) => `${place.slice(place.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${lock[place]?.version}`)
}

/** npm's mark on a record of a copy only dev tools use. */
const DEVELOPMENT = 'cdx:npm:package:development'
/** @param {Component} c */
const devCopy = (c) => (c.properties ?? []).some((p) => p.name === DEVELOPMENT && p.value === 'true')
/** @param {string} a @param {string} b */
const byText = (a, b) => a.localeCompare(b)

/**
 * npm's record cut down to the packages that ship, each listed once and marked required, with one dependency entry
 * for each and the app (see the top of this file). Throws, naming them, when npm has no record of a package that ships.
 * @param {Bom} whole npm sbom's record of the whole tree
 * @param {string[]} shipped `name@version` of each package that ships
 * @param {Record<string, unknown>} app what the file describes (its metadata.component)
 * @returns {Bom}
 */
export function shippedBom(whole, shipped, app) {
  const wanted = new Set(shipped)
  /** @type {Map<string, Component>} */ const kept = new Map()
  for (const c of whole.components) {
    const id = `${c.name}@${c.version}`
    const had = kept.get(id)
    if (wanted.has(id) && (!had || (devCopy(had) && !devCopy(c)))) kept.set(id, c)
  }
  const missing = [...wanted].filter((p) => !kept.has(p)).sort()
  if (missing.length) throw new Error(`npm sbom has no record of ${missing.length} package(s) that ship: ${missing.join(', ')}`)
  const refs = new Set([...kept.values()].map((c) => c['bom-ref']))
  const rootRef = String(whole.metadata?.component?.['bom-ref'] ?? '')
  const components = [...kept.values()]
    .map(({ properties, ...c }) => {
      const props = (properties ?? []).filter((p) => p.name !== DEVELOPMENT)
      return { ...c, scope: 'required', ...(props.length ? { properties: props } : {}) }
    })
    .sort((a, b) => byText(a['bom-ref'], b['bom-ref']))
  /** @type {Map<string, Set<string>>} */ const links = new Map()
  for (const d of whole.dependencies ?? []) {
    if (!refs.has(d.ref) && d.ref !== rootRef) continue
    const to = links.get(d.ref) ?? new Set()
    for (const r of d.dependsOn ?? []) if (refs.has(r)) to.add(r)
    links.set(d.ref, to)
  }
  const dependencies = [...links]
    .sort(([a], [b]) => (a === rootRef ? -1 : b === rootRef ? 1 : byText(a, b)))
    .map(([ref, to]) => ({ ref, dependsOn: [...to].sort(byText) }))
  return { ...whole, metadata: { ...whole.metadata, component: { ...whole.metadata?.component, ...app } }, components, dependencies }
}

/** Every .ts and .tsx file under a folder. @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))
}

/**
 * The `name@version` of every component the packaged app ships (see the top of this file): the packages packed in its
 * app.asar, Electron, and the libraries Vite bundles into out/, as the project's package-lock.json and src/ give them.
 * The SBOM lists these, and so do the third-party notices (scripts/release/notices.mjs, P4.27c).
 * @param {string} asarPath the packaged app's app.asar
 * @param {string} [root] the project folder (package-lock.json and src/), this repository unless given
 * @returns {{ packed: string[], electron: string, bundled: string[] }}
 */
export function shippedPackages(asarPath, root = ROOT) {
  /** @type {Record<string, LockEntry>} */
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8')).packages
  return {
    packed: packedPackages(asarPath),
    electron: `electron@${lock['node_modules/electron']?.version}`,
    bundled: bundledPackages(lock, importedNames(sourceFiles(join(root, 'src')).map((f) => readFileSync(f, 'utf8'))))
  }
}

/**
 * The archive of an unpacked app, wherever its system keeps it: <folder>/resources/app.asar (Windows and Linux,
 * looked for first), a Mac app's Contents/Resources/app.asar, or that of the one .app the folder holds.
 * @param {string} appDir an unpacked app folder, a .app, or a folder holding exactly one .app
 * @returns {string}
 */
export function asarPathIn(appDir) {
  const dir = resolve(appDir)
  const apps = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.app')) : []
  const places = [join(dir, 'resources', 'app.asar'), join(dir, 'Contents', 'Resources', 'app.asar'), ...(apps.length === 1 ? [join(dir, apps[0], 'Contents', 'Resources', 'app.asar')] : [])]
  const found = places.find((place) => existsSync(place))
  if (!found) throw new Error(`No app.asar found in ${dir}: it is neither an unpacked app (resources/app.asar), a Mac app (Contents/Resources/app.asar) nor a folder holding one .app`)
  return found
}

function main() {
  const [appDir, outDir] = process.argv.slice(2)
  if (!appDir || !outDir) {
    console.error('Usage: node scripts/release/sbom.mjs <unpacked app folder> <output folder>')
    process.exit(2)
  }
  // npm is npm.cmd on Windows, which only a shell can start; the arguments are fixed.
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['sbom', '--sbom-format', 'cyclonedx'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    shell: process.platform === 'win32'
  })
  if (r.status !== 0) throw new Error(`npm sbom failed (exit ${r.status}): ${(r.stderr ?? '').trim().split('\n').slice(-5).join(' ')}`)
  /** @type {Bom} */
  const whole = JSON.parse(r.stdout)
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  const { packed, electron, bundled } = shippedPackages(asarPathIn(appDir))
  const bom = shippedBom(whole, [...packed, electron, ...bundled], { type: 'application', name: pkg.productName, version: pkg.version })
  const out = join(resolve(outDir), `${pkg.productName} ${pkg.version} SBOM.cdx.json`)
  writeFileSync(out, `${JSON.stringify(bom, null, 2)}\n`)
  console.log(`SBOM: ${bom.components.length} packages (${new Set(packed).size} packed in app.asar, Electron, ${new Set(bundled).size} bundled into out/) in ${out}`)
}

/**
 * Whether Node runs this file itself, by any path to it (P4.27j): Node gives import.meta.url as the file's real path,
 * so both real paths are compared, never the path as typed, as notices.mjs and scripts/gate.mjs do. Through a
 * symlinked folder or file (a Windows junction, macOS's /tmp) the old comparison wrote nothing and exited 0 without
 * a word. On a subst drive the real paths match too: realpathSync.native takes both to the drive behind it (P4.27ja).
 */
function isMain() {
  if (!process.argv[1]) return false
  try {
    return realpathSync.native(process.argv[1]) === realpathSync.native(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isMain()) {
  try {
    main()
  } catch (err) {
    console.error(`sbom: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  }
}
