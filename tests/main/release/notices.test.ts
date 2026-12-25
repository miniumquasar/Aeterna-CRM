/**
 * The release domain: the third-party notices a firm reads (scripts/release/notices.mjs, docs/06_Plan.md P4.27c,
 * GAP-TRD-04). The script is run on made-up folders: a packaged app's folder (its app.asar, and Electron's licence and
 * Chromium's notices beside it) and a project (package.json, package-lock.json, node_modules and src/). It lists the
 * components the SBOM does, each with its own licence file, or the standard text of the licence its package.json names
 * (marked), or the table's settlement; a package with none of them stops it, naming the package.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { shippedPackages } from '../../../scripts/release/sbom.mjs'
// @ts-expect-error — a plain .mjs script
import { afterPack, BUILT_IN, compiledModules, licenceFiles, NOTICES_FILE, SETTLED, SHA2_NOTICE, STANDARD, writeNotices } from '../../../scripts/release/notices.mjs'

const ROOT = resolve(__dirname, '../../..')
const SCRIPT = join(ROOT, 'scripts', 'release', 'notices.mjs')

const made: string[] = []
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Writes each file (path → text) under `dir`. */
function files(dir: string, all: Record<string, string>): void {
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
}

type Node = { files?: Record<string, Node>; offset?: string; size?: number }

/** An app.asar as electron-builder writes one (a pickled JSON index, then the files), as in sbom.test.ts. */
function writeAsar(path: string, all: Record<string, string>): void {
  const index: Node = { files: {} }
  const chunks: Buffer[] = []
  let offset = 0
  for (const [file, text] of Object.entries(all)) {
    const parts = file.split('/')
    let node = index
    for (const part of parts.slice(0, -1)) node = (node.files ??= {})[part] ??= { files: {} }
    const data = Buffer.from(text)
    ;(node.files ??= {})[parts[parts.length - 1]] = { size: data.length, offset: String(offset) }
    chunks.push(data)
    offset += data.length
  }
  const json = Buffer.from(JSON.stringify(index))
  const header = Buffer.alloc(8 + Math.ceil(json.length / 4) * 4)
  header.writeUInt32LE(header.length - 4, 0)
  header.writeUInt32LE(json.length, 4)
  json.copy(header, 8)
  const size = Buffer.alloc(8)
  size.writeUInt32LE(4, 0)
  size.writeUInt32LE(header.length, 4)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, Buffer.concat([size, header, ...chunks]))
}

/**
 * `packed` is what the app.asar holds of the package beside its package.json (a compiled module, say); `at` is where
 * it is installed, in node_modules and in the archive, `node_modules/<name>` unless given (a second version, nested).
 */
type Pkg = { name: string; version: string; license?: unknown; author?: unknown; files?: Record<string, string>; deps?: Record<string, string>; packed?: Record<string, string>; at?: string }
const at = (p: Pkg): string => p.at ?? `node_modules/${p.name}`

const MIT_TEXT = 'MIT License\n\nCopyright (c) 2021 Grace Hopper\n\nPermission is hereby granted, free of charge …'

/** The packages the made-up app packs in its app.asar, each installed in the project's node_modules. */
const PACKED: Pkg[] = [
  { name: 'exceljs', version: '4.4.0', license: 'MIT', files: { 'License.MD': `${MIT_TEXT}\r\n\r\n` } },
  { name: 'two-texts', version: '1.0.0', license: '(MIT OR Apache-2.0)', files: { 'LICENSE-MIT': 'The MIT text', 'LICENCE.apache.txt': 'The Apache text', 'licensed.js': 'code' } },
  { name: 'saxes', version: '5.0.1', license: 'ISC', author: 'Louis-Dominique Dubeau <ldd@lddubeau.com>' },
  { name: 'victory-vendor', version: '36.9.2', license: 'MIT AND ISC', author: { name: 'Formidable', url: 'https://formidable.com' } }
]
/**
 * Two made-up packages npm could read no licence for, and a table that settles them: one states no licence, the other
 * names one that is not an SPDX id. SETTLED itself is empty (P11.2b) and the command line takes no table, so these go
 * only through the functions.
 */
const UNSETTLED: Pkg[] = [
  { name: 'no-licence', version: '0.1.1', author: 'Ada Example <ada@example.test>' },
  { name: 'old-mit', version: '0.1.0', license: 'MIT/X11', author: 'Ada Example <ada@example.test>' }
]
const TABLE = {
  'no-licence@0.1.1': { licence: 'NONE', read: 'made up: no licence field, no licence file', says: 'The package states no licence: it ships no licence file.' },
  'old-mit@0.1.0': { licence: 'MIT', read: 'made up: "license": "MIT/X11"', says: 'Its package.json names the licence "MIT/X11", the MIT licence.', standard: 'MIT' }
}
/** Electron, and a library the source imports that Vite bundles, with the package it depends on. */
const DEV: Pkg[] = [
  { name: 'electron', version: '42.11.18', license: 'MIT', files: { LICENSE: 'Copyright (c) Electron contributors' } },
  { name: 'react', version: '19.2.0', license: 'MIT', files: { LICENSE: 'Copyright (c) Meta Platforms, Inc. and affiliates.' }, deps: { scheduler: '^0.27.0' } },
  { name: 'scheduler', version: '0.27.0', license: 'MIT', files: { LICENSE: 'Copyright (c) Meta Platforms, Inc. and affiliates.' } }
]

/**
 * A made-up packaged app and its project: the app folder (app.asar packing `packed`, Electron's two files beside it)
 * and the project (package-lock.json placing every package, node_modules holding each, src/ importing react).
 */
function made_up(packed: Pkg[] = PACKED): { app: string; asar: string; root: string } {
  const root = tempDir('notices-project-')
  const app = tempDir('notices-app-')
  const all = [...packed, ...DEV]
  const lock = {
    '': { name: 'aeterna-crm', version: '5.1.0', dependencies: Object.fromEntries(packed.map((p) => [p.name, p.version])), devDependencies: { electron: '42.11.18', react: '19.2.0' } },
    ...Object.fromEntries(all.map((p) => [at(p), { version: p.version, ...(p.deps ? { dependencies: p.deps } : {}) }]))
  }
  files(root, {
    'package.json': JSON.stringify({ name: 'aeterna-crm', productName: 'AETERNA CRM', version: '5.1.0' }),
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: lock }),
    'src/renderer/main.tsx': "import { createRoot } from 'react'\n",
    ...Object.fromEntries(
      all.flatMap((p) => [
        [`${at(p)}/package.json`, JSON.stringify({ name: p.name, version: p.version, license: p.license, author: p.author })],
        ...Object.entries(p.files ?? {}).map(([f, text]) => [`${at(p)}/${f}`, text])
      ])
    )
  })
  const asar = join(app, 'resources', 'app.asar')
  writeAsar(asar, {
    'package.json': JSON.stringify({ name: 'aeterna-crm', version: '5.1.0' }),
    'out/main/index.js': 'console.log(1)',
    ...Object.fromEntries(packed.map((p) => [`${at(p)}/package.json`, JSON.stringify({ name: p.name, version: p.version })])),
    ...Object.fromEntries(packed.flatMap((p) => Object.entries(p.packed ?? {}).map(([f, text]) => [`${at(p)}/${f}`, text])))
  })
  files(app, { 'LICENSE.electron.txt': 'Copyright (c) Electron contributors', 'LICENSES.chromium.html': '<html>Chromium</html>' })
  return { app, asar, root }
}

/** The notices written for a made-up app, with a table of its own if given: the file's text and each component's entry by `name version`. */
function notices(m = made_up(), table?: object): { text: string; entry: (id: string) => string } {
  writeNotices(m.app, m.asar, m.root, table)
  const text = readFileSync(join(m.app, NOTICES_FILE), 'utf8')
  const entries = text.split(/\n={78}\n/).slice(1)
  return { text, entry: (id) => entries.find((e) => e.startsWith(`${id}\n`)) ?? `(no entry for ${id})` }
}

/** Runs the script (at `script`, its own path unless given) as a command on a made-up app folder and project, under the same Node. */
function command(m: { app: string; root: string }, script = SCRIPT): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [script, m.app, m.root], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
  return { status: r.status, out: `${r.stdout}${r.stderr}` }
}

describe('the components listed', () => {
  it('are the SBOM’s, from the same function, each once, in order of name, with the count', () => {
    const m = made_up()
    const { packed, electron, bundled } = shippedPackages(m.asar, m.root) as { packed: string[]; electron: string; bundled: string[] }
    const ids = [...new Set([...packed, electron, ...bundled])]
    expect(ids).toHaveLength(7)
    const { text } = notices(m)
    const listed = [...text.matchAll(/^ {2,3}\d+\. (\S+) (\S+) \(/gm)].map((x) => `${x[1]}@${x[2]}`)
    expect(listed).toEqual(['electron@42.11.18', 'exceljs@4.4.0', 'react@19.2.0', 'saxes@5.0.1', 'scheduler@0.27.0', 'two-texts@1.0.0', 'victory-vendor@36.9.2'])
    expect(listed.slice().sort()).toEqual(ids.slice().sort())
    expect(text).toContain('every package the installer ships (7)')
    expect(text.split(/\n={78}\n/)).toHaveLength(8)
  })

  it('point at Electron’s licence and Chromium’s notices in the same folder rather than repeat them', () => {
    const { text, entry } = notices()
    expect(text).toContain("Electron's own licence is in LICENSE.electron.txt, and the notices for Chromium, which Electron is built on, are\nin LICENSES.chromium.html")
    expect(entry('electron 42.11.18')).toBe(
      "electron 42.11.18\nLicence: MIT\nElectron's own licence is in LICENSE.electron.txt, and the notices for Chromium, which Electron is built on, are in LICENSES.chromium.html, both in this folder.\n"
    )
  })

  it('are not written, and the script stops, when the folder hasn’t Electron’s two files to point at', () => {
    const m = made_up()
    rmSync(join(m.app, 'LICENSES.chromium.html'))
    expect(() => writeNotices(m.app, m.asar, m.root)).toThrow(/has no LICENSES\.chromium\.html, which the notices point at/)
    expect(existsSync(join(m.app, NOTICES_FILE))).toBe(false)
  })
})

describe('each component’s text', () => {
  it('is its own licence file, whatever its case and extension, every one when it has more than one', () => {
    const { entry } = notices()
    expect(entry('exceljs 4.4.0')).toBe(`exceljs 4.4.0\nLicence: MIT\nThe text below is its own License.MD.\n${'-'.repeat(78)}\n${MIT_TEXT}\n`)
    const two = entry('two-texts 1.0.0')
    expect(two).toContain('Licence: (MIT OR Apache-2.0)\nThe text below is its own LICENCE.apache.txt and LICENSE-MIT.')
    expect(two).toContain('LICENCE.apache.txt:\n\nThe Apache text')
    expect(two).toContain('LICENSE-MIT:\n\nThe MIT text')
    expect(two).not.toContain('code')
    expect(licenceFiles(join(ROOT, 'node_modules', 'exceljs'))).toEqual(['LICENSE'])
  })

  it('is each installed version’s own, where a package is installed twice, one nested, and keeps a licence’s inner line breaks with Windows line ends made Unix (P4.27i)', () => {
    const twice: Pkg[] = [
      { name: 'twice', version: '2.0.0', license: 'MIT', files: { LICENSE: 'Copyright (c) 2024 Twice Two' } },
      { name: 'twice', version: '1.0.0', license: 'ISC', files: { 'LICENSE.txt': 'ISC License\r\n\r\nCopyright (c) 2019 Twice One\r\nThe rest.\r\n' }, at: 'node_modules/exceljs/node_modules/twice' }
    ]
    const { text, entry } = notices(made_up([...PACKED, ...twice]))
    expect(entry('twice 2.0.0')).toBe(`twice 2.0.0\nLicence: MIT\nThe text below is its own LICENSE.\n${'-'.repeat(78)}\nCopyright (c) 2024 Twice Two\n`)
    expect(entry('twice 1.0.0')).toBe(`twice 1.0.0\nLicence: ISC\nThe text below is its own LICENSE.txt.\n${'-'.repeat(78)}\nISC License\n\nCopyright (c) 2019 Twice One\nThe rest.\n`)
    expect(text.match(/^ {2,3}\d+\. twice /gm)).toHaveLength(2)
    expect(text).not.toContain('\r')
  })

  it('is, with no licence file, the standard text of the licence its package.json names, its author the copyright holder, marked as such', () => {
    const { entry } = notices()
    const saxes = entry('saxes 5.0.1')
    expect(saxes).toContain(
      'Licence: ISC\nThe package ships no licence file: the text below is the standard text of the ISC licence its package.json names, with the copyright line taken from its author field.'
    )
    expect(saxes).toContain(STANDARD.ISC('Louis-Dominique Dubeau <ldd@lddubeau.com>'))
    const victory = entry('victory-vendor 36.9.2')
    expect(victory).toContain('the standard text of the MIT and ISC licences its package.json names')
    expect(victory).toContain(`The standard MIT text:\n\n${STANDARD.MIT('Formidable (https://formidable.com)')}`)
    expect(victory).toContain(`The standard ISC text:\n\n${STANDARD.ISC('Formidable (https://formidable.com)')}`)
  })

  it('is the table’s for a package npm records no licence for: one that states none, and one given a standard text', () => {
    const { entry } = notices(made_up([...PACKED, ...UNSETTLED]), TABLE)
    expect(entry('no-licence 0.1.1')).toBe(`no-licence 0.1.1\nLicence: NONE: none stated\n${TABLE['no-licence@0.1.1'].says}\n`)
    const old = entry('old-mit 0.1.0')
    expect(old).toContain(`Licence: MIT\n${TABLE['old-mit@0.1.0'].says}`)
    expect(old).toContain(STANDARD.MIT('Ada Example <ada@example.test>'))
  })

  it('settles only packages the lock file ships: the table is empty since the two it named left the tree (P11.2b)', () => {
    const lock = (JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as { packages: Record<string, { version?: string; dev?: boolean }> }).packages
    const places = Object.entries(lock).filter(([place, e]) => place !== '' && e.dev !== true)
    const shipped = new Set(places.map(([place, e]) => `${place.slice(place.lastIndexOf('node_modules/') + 'node_modules/'.length)}@${e.version}`))
    expect(shipped.has('exceljs@4.4.0')).toBe(true)
    expect(Object.keys(SETTLED as object).filter((id) => !shipped.has(id))).toEqual([])
    expect(Object.keys(SETTLED as object)).toEqual([])
    for (const gone of ['buffers', 'chainsaw']) expect([...shipped].filter((id) => id.startsWith(`${gone}@`)), gone).toEqual([])
  })
})

describe('a package that can’t be given a notice', () => {
  it('stops the script with a non-zero exit, naming it, when it has no licence id, no licence file and no table entry, and nothing is written', () => {
    const m = made_up([...PACKED, { name: 'nameless', version: '2.0.0', author: 'Someone' }])
    const r = command(m)
    expect(r.status).toBe(1)
    expect(r.out).toContain('notices: no notice for 1 shipped package(s): nameless@2.0.0 has no licence id in its package.json, no licence file and no entry in SETTLED')
    expect(existsSync(join(m.app, NOTICES_FILE))).toBe(false)
    const ok = made_up()
    expect(command(ok)).toEqual({ status: 0, out: `Third-party notices: 7 components in ${join(ok.app, NOTICES_FILE)}\n` })
  })

  it('stops it too for a version the table doesn’t name, for a package the table doesn’t name at all, and for a licence with no standard text here', () => {
    const later = made_up([...PACKED, ...UNSETTLED.map((p) => (p.name === 'no-licence' ? { ...p, version: '0.1.2' } : p))])
    expect(() => writeNotices(later.app, later.asar, later.root, TABLE)).toThrow(/no-licence@0\.1\.2 has no licence id in its package\.json, no licence file and no entry in SETTLED/)
    const unsettled = made_up([...PACKED, ...UNSETTLED])
    expect(() => writeNotices(unsettled.app, unsettled.asar, unsettled.root)).toThrow(/no notice for 2 shipped package\(s\): no-licence@0\.1\.1 has no licence id/)
    const bsd = made_up([...PACKED, { name: 'bsd-only', version: '1.0.0', license: 'BSD-3-Clause', author: 'A' }])
    expect(() => writeNotices(bsd.app, bsd.asar, bsd.root)).toThrow(/bsd-only@1\.0\.0 ships no licence file, and there is no standard text here for BSD-3-Clause/)
  })
})

describe('the command started through a link (P4.27h)', () => {
  /** Links into the repository, each taken away by itself first: on Windows a recursive removal goes through a junction and empties what it names. */
  const links: string[] = []
  const dirs: string[] = []
  afterEach(() => {
    for (const link of links.splice(0)) unlinkSync(link)
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('runs through a symlinked folder (a junction on Windows), writing the notices or stopping as by its own path, never exiting 0 without a word', () => {
    const dir = mkdtempSync(join(tmpdir(), 'notices-link-'))
    dirs.push(dir)
    const link = join(dir, 'release')
    symlinkSync(join(ROOT, 'scripts', 'release'), link, 'junction')
    links.push(link)
    const linked = join(link, 'notices.mjs')
    const ok = made_up()
    expect(command(ok, linked)).toEqual({ status: 0, out: `Third-party notices: 7 components in ${join(ok.app, NOTICES_FILE)}\n` })
    const nameless = made_up([...PACKED, { name: 'nameless', version: '2.0.0', author: 'Someone' }])
    expect(command(nameless, linked)).toMatchObject({ status: 1, out: expect.stringContaining('notices: no notice for 1 shipped package(s): nameless@2.0.0') })
    const r = spawnSync(process.execPath, [linked], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    expect([r.status, `${r.stdout}${r.stderr}`]).toEqual([2, 'Usage: node scripts/release/notices.mjs <unpacked app folder> [project folder]\n'])
  })
})

describe('code another project wrote, built into a package’s compiled module (P4.27g)', () => {
  const DB = 'better-sqlite3-multiple-ciphers'
  /** A package packing a compiled module in app.asar, with its own licence file. */
  const compiled = (name: string, version: string, module: string): Pkg => ({ name, version, license: 'MIT', files: { LICENSE: `Copyright (c) the ${name} authors` }, packed: { [module]: 'compiled' } })

  it('is listed in that package’s entry, each part with its licence and the text the licence asks for, none counted as a package', () => {
    const m = made_up([...PACKED, compiled(DB, '12.11.1', 'build/Release/better_sqlite3.node')])
    expect([...(compiledModules(m.asar) as Map<string, string[]>)]).toEqual([[`${DB}@12.11.1`, ['build/Release/better_sqlite3.node']]])
    const { text, entry } = notices(m)
    const db = entry(`${DB} 12.11.1`)
    const { says, parts } = BUILT_IN[`${DB}@12.11.1`] as { says: string; parts: { name: string; licence: string; says: string; text?: string }[] }
    expect(db).toMatch(new RegExp(`^${DB} 12\\.11\\.1\\nLicence: MIT\\nThe text below is its own LICENSE\\. ${says.replace(/[.()/]/g, '\\$&')}\\n-{78}\\nCopyright \\(c\\) the ${DB} authors\\n`))
    for (const p of parts) expect(db).toContain(`${'-'.repeat(78)}\nBuilt into it: ${p.name} (${p.licence})\n${p.says}\n${p.text ? `\n${p.text}\n` : ''}`)
    expect(parts.map((p) => [p.name, p.licence])).toEqual([
      ['SQLite3 Multiple Ciphers 2.3.5', 'MIT'],
      ['AEGIS (libaegis)', 'MIT'],
      ['SHA-2 (sha2.c: SHA-224, SHA-256, SHA-384 and SHA-512)', 'BSD-3-Clause'],
      ['SQLite 3.53.2', 'public domain'],
      ['MD5', 'public domain'],
      ['SHA-1', 'public domain'],
      ['ChaCha20 and Poly1305', 'public domain'],
      ['fast-pbkdf2', 'CC0-1.0'],
      ['Argon2 and BLAKE2b', 'CC0-1.0 OR Apache-2.0']
    ])
    expect(db).toContain(STANDARD.MIT('2006-2026 Ulrich Telle'))
    expect(db).toContain(STANDARD.MIT('2023-2024 Frank Denis'))
    expect(db).toContain(SHA2_NOTICE)
    // The Windows job counts the lines that start "Licence: " (P4.27e): still one for each package.
    expect(text.match(/^Licence: /gm)).toHaveLength(8)
    expect(text).toContain('every package the installer ships (8)')
    expect(text).toContain("Where a\npackage's compiled module holds code from other projects, its entry lists that code too")
    expect(text).toContain('The typefaces AETERNA CRM bundles are font files, not packages: their licences are on its About screen')
  })

  it('stops the script, naming the package and its module, when the table names nothing for it, or not for that version', () => {
    const other = made_up([...PACKED, compiled('native-thing', '1.0.0', 'prebuilds/win32-x64/thing.node')])
    expect(() => writeNotices(other.app, other.asar, other.root)).toThrow(
      /native-thing@1\.0\.0 ships compiled code \(prebuilds\/win32-x64\/thing\.node\), and BUILT_IN names nothing built into it: read what its native source builds in, and add it/
    )
    expect(existsSync(join(other.app, NOTICES_FILE))).toBe(false)
    const later = made_up([...PACKED, compiled(DB, '12.11.2', 'build/Release/better_sqlite3.node')])
    expect(() => writeNotices(later.app, later.asar, later.root)).toThrow(/better-sqlite3-multiple-ciphers@12\.11\.2 ships compiled code \(build\/Release\/better_sqlite3\.node\)/)
  })

  it('is what the installed module’s own source says, for the version installed', () => {
    const dir = join(ROOT, 'node_modules', DB)
    expect((JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string }).version).toBe('12.11.1')
    const source = readFileSync(join(dir, 'deps', 'sqlite3', 'sqlite3.c'), 'utf8').replace(/\r\n?/g, '\n')
    // Each tried by itself, so a failure names what is missing rather than printing the 13 MB file.
    const says = (what: string | RegExp): void => expect(typeof what === 'string' ? source.includes(what) : what.test(source), `sqlite3.c says ${String(what)}`).toBe(true)
    says('#define SQLITE3MC_VERSION_STRING     "SQLite3 Multiple Ciphers 2.3.5"')
    says('#define SQLITE_VERSION        "3.53.2"')
    says(/\*\* Copyright: {3}\(c\) 2006-20\d\d Ulrich Telle\n\*\* License: {5}MIT\n/)
    says(/\*\* Copyright: {3}\(c\) 20\d\d-2026 Ulrich Telle\n/)
    says('** Copyright:   (c) 2023-2024 Frank Denis\n** SPDX-License-Identifier: MIT\n')
    says(SHA2_NOTICE.split('\n').map((l: string) => (l === '' ? ' *' : ` * ${l}`)).join('\n'))
    expect(BUILT_IN[`${DB}@12.11.1`].read).toMatch(/^node_modules\/better-sqlite3-multiple-ciphers: binding\.gyp builds build\/Release\/better_sqlite3\.node/)
  })
})

describe('electron-builder’s afterPack hook', () => {
  it('is the script, named in electron-builder.yml and, by its full path, by the Linux cross-build, whose staging copy has no scripts/ (P4.27d)', async () => {
    expect(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')).toMatch(/^afterPack: \.\/scripts\/release\/notices\.mjs$/m)
    expect(typeof afterPack).toBe('function')
    const cross = readFileSync(join(ROOT, 'scripts', 'release', 'build-win-on-linux.mjs'), 'utf8')
    expect(cross).toContain("    `-c.afterPack=${join(root, 'scripts', 'release', 'notices.mjs')}`,\n")
    expect(cross.indexOf('-c.afterPack=')).toBeGreaterThan(cross.indexOf("'electron-builder', '--win'"))
  })

  const context = (appOutDir: string, electronPlatformName: string): object => ({ appOutDir, electronPlatformName, packager: { appInfo: { productFilename: 'AETERNA CRM' } } })

  it('writes the notices into the app’s folder on Windows and Linux, beside Electron’s two files', async () => {
    const m = made_up()
    await afterPack(context(m.app, 'win32'), m.root)
    expect(readFileSync(join(m.app, NOTICES_FILE), 'utf8')).toMatch(/^AETERNA CRM 5\.1\.0: third-party notices\n/)
  })

  it('writes them into the app’s Contents/Resources on macOS, where electron-builder moves Electron’s two files and app.asar is', async () => {
    const m = made_up()
    const resources = join(m.app, 'AETERNA CRM.app', 'Contents', 'Resources')
    mkdirSync(resources, { recursive: true })
    for (const f of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) writeFileSync(join(resources, f), readFileSync(join(m.app, f)))
    writeFileSync(join(resources, 'app.asar'), readFileSync(m.asar))
    await afterPack(context(m.app, 'darwin'), m.root)
    expect(existsSync(join(resources, NOTICES_FILE))).toBe(true)
    expect(existsSync(join(m.app, NOTICES_FILE))).toBe(false)
  })
})

describe('the Windows job’s check of the notices (P4.27e)', () => {
  const wf = readFileSync(join(ROOT, '.github', 'workflows', 'build.yml'), 'utf8')
  const windows = /^ {2}windows:\n((?: {4}.*\n|\n)+)/m.exec(wf)?.[1] ?? ''
  const STEP = /\n {6}- name: Check the app's folder holds the third-party notices\n {8}shell: bash\n {8}run: \|\n((?: {10}.*\n)+)/.exec(windows)
  /** GitHub's runner runs a `shell: bash` step with Git for Windows' bash on Windows, and so: -e and pipefail. */
  const BASH = process.platform === 'win32' ? join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe') : 'bash'

  /** The step's commands run in a made-up checkout whose release/win-unpacked holds `text` as the notices (none for null). */
  function step(text: string | null): { status: number | null; out: string } {
    const dir = tempDir('notices-step-')
    mkdirSync(join(dir, 'release', 'win-unpacked'), { recursive: true })
    if (text !== null) writeFileSync(join(dir, 'release', 'win-unpacked', NOTICES_FILE), text)
    const run = spawnSync(BASH, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', (STEP?.[1] ?? 'exit 99').replace(/^ {10}/gm, '')], { cwd: dir, encoding: 'utf8' })
    return { status: run.status, out: `${run.stdout}${run.stderr}` }
  }

  it('comes after packaging and the architecture and fuse checks, before the packaged smoke test, with no if:', () => {
    const at = windows.indexOf(STEP?.[0] ?? '\0')
    expect(at).toBeGreaterThan(windows.indexOf('\n      - name: Check the app and its database module are for x64, and the fuses are set\n'))
    expect(windows.indexOf('--win --publish never')).toBeLessThan(at)
    expect(at).toBeLessThan(windows.indexOf('\n      - name: Smoke test the packaged app, with the sandbox on\n'))
    expect(STEP?.[0]).not.toMatch(/\bif:/)
  })

  it('fails the job, saying why, when the file is missing or empty', () => {
    for (const text of [null, '']) {
      const run = step(text)
      expect(run.status).toBe(1)
      expect(run.out).toBe("::error::release/win-unpacked/THIRD-PARTY-NOTICES.txt is missing or empty: electron-builder.yml's afterPack did not write it\n")
    }
  })

  it('passes with the notices the script writes, printing their heading, how many components they list and their size', () => {
    const m = made_up()
    const { count } = writeNotices(m.app, m.asar, m.root) as { count: number }
    const text = readFileSync(join(m.app, NOTICES_FILE), 'utf8')
    const run = step(text)
    expect(run.status).toBe(0)
    expect(run.out).toBe(`AETERNA CRM 5.1.0: third-party notices\n${count} components, ${Buffer.byteLength(text)} bytes\n`)
  })
})
