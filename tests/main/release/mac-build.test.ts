/**
 * The release domain: the Mac app (block 9G, OD-132; docs/06_Plan.md P9.62). scripts/release/mac-app-check.mjs judges
 * a built .app by reading its files, so a made-up one of plain files stands in for it here: nothing in this file needs
 * a Mac, runs a Mac program or signs anything. The tamper check and the SBOM find the app in a Mac's layout as well as
 * in Windows' and Linux's (P9.62a).
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_ID, PRODUCT_NAME } from '@shared/product'
// @ts-expect-error — a plain .mjs script
import { defaultAppDir, findApp } from '../../../scripts/release/asar-tamper-check.mjs'
// @ts-expect-error — a plain .mjs script
import { SENTINEL } from '../../../scripts/release/fuses.mjs'
// @ts-expect-error — a plain .mjs script
import { asarHeaderHash, macAppProblems, plistProblems } from '../../../scripts/release/mac-app-check.mjs'
// @ts-expect-error — a plain .mjs script
import { asarPathIn } from '../../../scripts/release/sbom.mjs'

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')
const VERSION = (JSON.parse(read('package.json')) as { version: string }).version
const WANT = { appId: APP_ID, version: VERSION, productName: PRODUCT_NAME }
const MODULE = 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node'
const PROGRAM = `Contents/MacOS/${PRODUCT_NAME}`
const NOTICES = 'Contents/Resources/THIRD-PARTY-NOTICES.txt'

/** A new temporary folder, removed after the test that made it. */
const made: string[] = []
const tempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The start of a 64-bit Mac program for one processor: all that tells its architecture. */
function macho(cpu: 'arm64' | 'x64'): Buffer {
  const header = Buffer.alloc(32)
  header.writeUInt32LE(0xfeedfacf, 0)
  header.writeUInt32LE(cpu === 'arm64' ? 0x0100000c : 0x01000007, 4)
  return header
}

/** An archive in asar's layout holding one file, out/main/index.js, with the database module listed beside it. */
function asar(moduleEntry: Record<string, unknown>, body = 'console.log(1)'): Buffer {
  let node: Record<string, unknown> = moduleEntry
  for (const part of MODULE.split('/').reverse()) node = { files: { [part]: node } }
  const index = { files: { ...(node.files as object), out: { files: { main: { files: { 'index.js': { size: body.length, offset: '0' } } } } } } }
  const json = Buffer.from(JSON.stringify(index))
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)])
  const head = Buffer.alloc(16)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(8 + padded.length, 4)
  head.writeUInt32LE(4 + padded.length, 8)
  head.writeUInt32LE(json.length, 12)
  return Buffer.concat([head, padded, Buffer.from(body)])
}

/** A binary carrying the fuses the way @electron/fuses writes them: the sentinel, a version, a length, a byte a fuse. */
function withFuses(wire: string): Buffer {
  return Buffer.concat([macho('arm64'), Buffer.from('…framework…'), Buffer.from(SENTINEL as string, 'ascii'), Buffer.from([1, wire.length]), Buffer.from(wire, 'ascii'), Buffer.from('…')])
}

interface Plist {
  id?: string
  version?: string
  /** LSMinimumSystemVersion; null leaves the key out. */
  minimum?: string | null
  /** NSHighResolutionCapable; null leaves the key out. */
  sharp?: boolean | null
  /** NSPrefersDisplaySafeAreaCompatibilityMode; null leaves the key out. */
  safeArea?: boolean | null
  category?: string
  algorithm?: string
  /** The archive's hash; null leaves ElectronAsarIntegrity out. */
  hash: string | null
}

/** An Info.plist in the shape electron-builder writes: keys in order, strings, true and false, and dictionaries inside dictionaries. */
function plist(p: Plist): string {
  const flag = (key: string, value: boolean | null | undefined, fallback: boolean): string[] =>
    value === null ? [] : [`    <key>${key}</key>`, `    <${String(value ?? fallback)}/>`]
  const text = (key: string, value: string | null): string[] => (value === null ? [] : [`    <key>${key}</key>`, `    <string>${value}</string>`])
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '  <dict>',
    ...text('CFBundleExecutable', PRODUCT_NAME),
    ...text('CFBundleIdentifier', p.id ?? APP_ID),
    ...text('CFBundleShortVersionString', p.version ?? VERSION),
    ...(p.hash === null
      ? []
      : [
          '    <key>ElectronAsarIntegrity</key>',
          '    <dict>',
          '      <key>Resources/app.asar</key>',
          '      <dict>',
          '        <key>algorithm</key>',
          `        <string>${p.algorithm ?? 'SHA256'}</string>`,
          '        <key>hash</key>',
          `        <string>${p.hash}</string>`,
          '      </dict>',
          '    </dict>'
        ]),
    ...text('LSApplicationCategoryType', p.category ?? 'public.app-category.business'),
    '    <key>LSEnvironment</key>',
    '    <dict>',
    '      <key>MallocNanoZone</key>',
    '      <string>0</string>',
    '    </dict>',
    ...text('LSMinimumSystemVersion', p.minimum === undefined ? '12.0' : p.minimum),
    '    <key>NSAppTransportSecurity</key>',
    '    <dict>',
    '      <key>NSAllowsLocalNetworking</key>',
    '      <true/>',
    '      <key>NSExceptionDomains</key>',
    '      <dict>',
    '        <key>localhost</key>',
    '        <dict>',
    '          <key>NSIncludesSubdomains</key>',
    '          <false/>',
    '        </dict>',
    '      </dict>',
    '    </dict>',
    ...flag('NSHighResolutionCapable', p.sharp, true),
    ...flag('NSPrefersDisplaySafeAreaCompatibilityMode', p.safeArea, false),
    '    <key>NSSupportsAutomaticGraphicsSwitching</key>',
    '    <true/>',
    '  </dict>',
    '</plist>',
    ''
  ].join('\n')
}

interface Fake {
  program?: 'arm64' | 'x64'
  module?: 'arm64' | 'x64'
  /** The module's entry in the archive's index. */
  moduleEntry?: Record<string, unknown>
  /** The fuses in the Electron Framework, a character a fuse in wire order. */
  fuses?: string
  /** Info.plist, given the hash of the archive as it is on disk. */
  plist?: (hash: string) => string
  /** The notices' text; null leaves the file out. */
  notices?: string | null
}

/** A made-up AETERNA CRM.app of plain files, as the build asks unless told otherwise; its path. */
function fakeApp(fake: Fake = {}): string {
  const app = join(tempDir('mac-app-'), `${PRODUCT_NAME}.app`)
  const put = (path: string, data: Buffer | string): void => {
    mkdirSync(dirname(join(app, path)), { recursive: true })
    writeFileSync(join(app, path), data)
  }
  const archive = asar(fake.moduleEntry ?? { size: 32, unpacked: true })
  put(PROGRAM, macho(fake.program ?? 'arm64'))
  chmodSync(join(app, PROGRAM), 0o755)
  put('Contents/Resources/app.asar', archive)
  put(`Contents/Resources/app.asar.unpacked/${MODULE}`, macho(fake.module ?? 'arm64'))
  put('Contents/Frameworks/Electron Framework.framework/Electron Framework', withFuses(fake.fuses ?? '00001100'))
  put('Contents/Info.plist', (fake.plist ?? ((hash) => plist({ hash })))(asarHeaderHash(archive) as string))
  if (fake.notices !== null) put(NOTICES, fake.notices ?? 'Third-party notices\n')
  return app
}

type Call = [command: string, args: string[], argumentCount: number]
/** A stand-in for spawnSync that records each call and answers with the given exit code. */
function recorder(status: number | null, stderr = ''): { calls: Call[]; run: (...given: unknown[]) => { status: number | null; stderr: Buffer } } {
  const calls: Call[] = []
  return {
    calls,
    run: (...given) => {
      calls.push([given[0] as string, given[1] as string[], given.length])
      return { status, stderr: Buffer.from(stderr) }
    }
  }
}
/** The app's problems as a Linux build host sees them: files only, and nothing may be run. */
function problems(app: string): string[] {
  const { calls, run } = recorder(0)
  const found = macAppProblems(app, WANT, { platform: 'linux', run }) as string[]
  expect(calls).toEqual([])
  return found
}

describe('the Mac app check (scripts/release/mac-app-check.mjs)', () => {
  it('finds nothing wrong with an Apple-silicon app whose program, module, fuses, Info.plist, archive hash and notices are as the build asks', () => {
    expect(problems(fakeApp())).toEqual([])
  })

  it('names a program built for Intel', () => {
    expect(problems(fakeApp({ program: 'x64' }))).toEqual([`The app's program is Mach-O x64, wanted Mach-O arm64: ${PROGRAM}`])
  })

  it.skipIf(process.platform === 'win32')('names a program that may not be executed', () => {
    const app = fakeApp()
    chmodSync(join(app, PROGRAM), 0o644)
    expect(problems(app)).toEqual([`The app's program may not be executed (no execute permission): ${PROGRAM}`])
  })

  it('names a database module that is another processor’s, or the Linux build still', () => {
    expect(problems(fakeApp({ module: 'x64' }))).toEqual([`The database module is Mach-O x64, wanted Mach-O arm64: Contents/Resources/app.asar.unpacked/${MODULE}`])
    const app = fakeApp()
    const elf = Buffer.alloc(64)
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(elf)
    elf.writeUInt16LE(0x3e, 18)
    writeFileSync(join(app, 'Contents/Resources/app.asar.unpacked', MODULE), elf)
    expect(problems(app)).toEqual([`The database module is ELF x64, wanted Mach-O arm64: Contents/Resources/app.asar.unpacked/${MODULE}`])
  })

  it('names a module the archive packs instead of leaving it beside the archive', () => {
    expect(problems(fakeApp({ moduleEntry: { size: 32, offset: '14' } }))).toEqual([`The archive doesn't list the database module as unpacked: ${MODULE}`])
  })

  it('names each fuse that is not as electron-builder.yml asks, and a framework with no fuses', () => {
    expect(problems(fakeApp({ fuses: '00011100' }))).toEqual(['Fuse enableNodeCliInspectArguments: true, wanted false'])
    expect(problems(fakeApp({ fuses: '10000100' }))).toEqual(['Fuse runAsNode: true, wanted false', 'Fuse enableEmbeddedAsarIntegrityValidation: false, wanted true'])
    const app = fakeApp()
    writeFileSync(join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework'), macho('arm64'))
    expect(problems(app)).toEqual(['The Electron Framework holds no fuse sentinel'])
  })

  it('names another app’s bundle id', () => {
    expect(problems(fakeApp({ plist: (hash) => plist({ hash, id: 'com.example.other' }) }))).toEqual([`Info.plist: CFBundleIdentifier is com.example.other, wanted ${APP_ID}`])
  })

  it('names an archive hash that is one character off: with the integrity fuse on, that app quits as it starts', () => {
    let recorded = ''
    let real = ''
    const app = fakeApp({
      plist: (hash) => {
        real = hash
        recorded = `${hash.slice(0, -1)}${hash.endsWith('0') ? '1' : '0'}`
        return plist({ hash: recorded })
      }
    })
    expect(problems(app)).toEqual([`Info.plist's SHA-256 for Resources/app.asar (${recorded}) is not the archive's (${real}): the app would quit as it starts`])
  })

  it('names an Info.plist with no hash for the archive, once', () => {
    expect(problems(fakeApp({ plist: () => plist({ hash: null }) }))).toEqual(['Info.plist: ElectronAsarIntegrity has no entry for Resources/app.asar'])
    expect(problems(fakeApp({ plist: () => plist({ hash: 'abc123' }) }))).toEqual(['Info.plist: ElectronAsarIntegrity has no SHA-256 hash for Resources/app.asar'])
  })

  it('names notices that are missing or empty', () => {
    expect(problems(fakeApp({ notices: null }))).toEqual([`The third-party notices are missing: ${NOTICES}`])
    expect(problems(fakeApp({ notices: '' }))).toEqual([`The third-party notices are empty: ${NOTICES}`])
  })

  it('names every missing part of a folder that is not the app', () => {
    const empty = join(tempDir('mac-app-'), `${PRODUCT_NAME}.app`)
    mkdirSync(empty)
    expect(problems(empty)).toEqual([
      `The app's program is missing: ${PROGRAM}`,
      'The archive is missing: Contents/Resources/app.asar',
      `The database module is missing beside the archive: Contents/Resources/app.asar.unpacked/${MODULE}`,
      'The Electron Framework is missing: Contents/Frameworks/Electron Framework.framework/Electron Framework',
      'Info.plist is missing: Contents/Info.plist',
      `The third-party notices are missing: ${NOTICES}`
    ])
  })

  it('on a Mac asks Apple’s own codesign to verify the app, and never to sign it', () => {
    const app = fakeApp()
    const good = recorder(0)
    expect(macAppProblems(app, WANT, { platform: 'darwin', run: good.run })).toEqual([])
    expect(good.calls).toEqual([['/usr/bin/codesign', ['--verify', '--deep', '--strict', app], 2]])
    const bad = recorder(1, `${app}: a sealed resource is missing or invalid\n`)
    expect(macAppProblems(app, WANT, { platform: 'darwin', run: bad.run })).toEqual([`codesign doesn't verify the app (exit 1): ${app}: a sealed resource is missing or invalid`])
    expect(bad.calls).toEqual(good.calls)
    const absent = macAppProblems(app, WANT, { platform: 'darwin', run: () => ({ status: null, error: new Error('spawnSync /usr/bin/codesign ENOENT') }) })
    expect(absent).toEqual(["codesign couldn't be run: spawnSync /usr/bin/codesign ENOENT"])
  })

  it('off a Mac runs nothing at all', () => {
    for (const platform of ['linux', 'win32'] as const) {
      const { calls, run } = recorder(1)
      expect(macAppProblems(fakeApp(), WANT, { platform, run })).toEqual([])
      expect(calls).toEqual([])
    }
  })
})

describe('Info.plist, read as text', () => {
  const HASH = 'a'.repeat(64)
  const check = (p: Partial<Plist>): string[] => plistProblems(plist({ hash: HASH, ...p }), WANT) as string[]

  it('passes the plist electron-builder writes for this app and version', () => {
    expect(check({})).toEqual([])
    expect(check({ safeArea: null })).toEqual([])
    expect(check({ minimum: '13.3.1' })).toEqual([])
  })

  it('names the version, the oldest macOS, the sharpness, the notch setting and the category when they are not the build’s', () => {
    expect(check({ version: '5.0.0' })).toEqual([`Info.plist: CFBundleShortVersionString is 5.0.0, wanted ${VERSION}`])
    expect(check({ minimum: '11.0' })).toEqual(['Info.plist: LSMinimumSystemVersion is 11.0, wanted 12.0 or later'])
    expect(check({ minimum: '10.15' })).toEqual(['Info.plist: LSMinimumSystemVersion is 10.15, wanted 12.0 or later'])
    expect(check({ minimum: null })).toEqual(['Info.plist: LSMinimumSystemVersion is missing, wanted 12.0 or later'])
    expect(check({ sharp: false })).toEqual(['Info.plist: NSHighResolutionCapable is false, wanted true'])
    expect(check({ sharp: null })).toEqual(['Info.plist: NSHighResolutionCapable is missing, wanted true'])
    expect(check({ safeArea: true })).toEqual(['Info.plist: NSPrefersDisplaySafeAreaCompatibilityMode is true, wanted false or absent'])
    expect(check({ category: 'public.app-category.games' })).toEqual(['Info.plist: LSApplicationCategoryType is public.app-category.games, wanted public.app-category.business'])
  })

  it('wants the archive’s entry to give SHA256 and a hash of 64 hexadecimal digits', () => {
    expect(check({ algorithm: 'SHA512' })).toEqual(["Info.plist: ElectronAsarIntegrity's algorithm for Resources/app.asar is SHA512, wanted SHA256"])
    expect(check({ hash: 'abc123' })).toEqual(['Info.plist: ElectronAsarIntegrity has no SHA-256 hash for Resources/app.asar'])
    expect(check({ hash: null })).toEqual(['Info.plist: ElectronAsarIntegrity has no entry for Resources/app.asar'])
    const elsewhere = plist({ hash: HASH }).replace('<key>Resources/app.asar</key>', '<key>Resources/other.asar</key>')
    expect(plistProblems(elsewhere, WANT)).toEqual(['Info.plist: ElectronAsarIntegrity has no entry for Resources/app.asar'])
  })

  it('reads an empty text as a plist with nothing in it', () => {
    expect(plistProblems('', WANT)).toEqual([
      `Info.plist: CFBundleIdentifier is missing, wanted ${APP_ID}`,
      `Info.plist: CFBundleShortVersionString is missing, wanted ${VERSION}`,
      'Info.plist: LSMinimumSystemVersion is missing, wanted 12.0 or later',
      'Info.plist: NSHighResolutionCapable is missing, wanted true',
      'Info.plist: LSApplicationCategoryType is missing, wanted public.app-category.business',
      'Info.plist: ElectronAsarIntegrity has no entry for Resources/app.asar'
    ])
  })
})

describe('the archive’s hash', () => {
  it('is the SHA-256 of the index text alone, as Electron checks it: the files after it play no part', () => {
    const entry = { size: 32, unpacked: true }
    const archive = asar(entry)
    const json = archive.subarray(16, 16 + archive.readUInt32LE(12))
    expect(JSON.parse(json.toString('utf8'))).toHaveProperty('files.out.files.main.files')
    expect(asarHeaderHash(archive)).toBe(createHash('sha256').update(json).digest('hex'))
    expect(asarHeaderHash(asar(entry, 'console.log(2)'))).toBe(asarHeaderHash(archive))
    expect(asarHeaderHash(asar({ size: 33, unpacked: true }))).not.toBe(asarHeaderHash(archive))
  })
})

describe('the check from the command line', () => {
  const script = join(ROOT, 'scripts/release/mac-app-check.mjs')
  const run = (...args: string[]): { status: number | null; out: string } => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
    return { status: r.status, out: `${r.stdout}${r.stderr}` }
  }

  // On a Mac the command line runs the real codesign, which a made-up app of plain files can't pass.
  it.skipIf(process.platform === 'darwin')('says so when the app has no problems, by the names in electron-builder.yml and package.json', () => {
    expect(run(fakeApp())).toEqual({ status: 0, out: 'Mac app: no problems\n' })
  })

  it.skipIf(process.platform === 'darwin')('prints each problem under the app’s path and fails', () => {
    const app = fakeApp({ program: 'x64', notices: null })
    expect(run(app)).toEqual({ status: 1, out: `${app}:\n  The app's program is Mach-O x64, wanted Mach-O arm64: ${PROGRAM}\n  The third-party notices are missing: ${NOTICES}\n` })
  })

  it('fails when there is no app at the path', () => {
    const missing = join(tempDir('mac-app-'), 'Nothing.app')
    expect(run(missing)).toEqual({ status: 1, out: `${missing} not found — build it first (npm run dist:mac), or give the .app's path\n` })
  })
})

/** A made-up unpacked Windows or Linux build: the program among the files electron-builder puts beside it, and the archive. */
function fakeUnpacked(name: string, program: string): string {
  const dir = join(tempDir('unpacked-'), name)
  mkdirSync(join(dir, 'resources'), { recursive: true })
  for (const file of ['LICENSE.electron.txt', 'ffmpeg.dll', 'libffmpeg.so', 'resources.pak', 'chrome_crashpad_handler', 'chrome-sandbox', `Uninstall ${PRODUCT_NAME}.exe`, program]) {
    writeFileSync(join(dir, file), file)
  }
  for (const file of ['chrome_crashpad_handler', 'chrome-sandbox', 'libffmpeg.so', program]) chmodSync(join(dir, file), 0o755)
  writeFileSync(join(dir, 'resources', 'app.asar'), asar({ size: 32, unpacked: true }))
  return dir
}

describe('where the tamper check looks for the app (scripts/release/asar-tamper-check.mjs)', () => {
  const find = findApp as (dir: string, platform?: string) => { exe: string; asar: string }

  it('looks, when no folder is given, where each system’s own build lands: on a Mac the Apple-silicon folder, and no Intel one', () => {
    expect(defaultAppDir('win32')).toBe('release/win-unpacked')
    expect(defaultAppDir('darwin')).toBe('release/mac-arm64')
    expect(defaultAppDir('linux')).toBe('release/linux-unpacked')
    expect(defaultAppDir('freebsd')).toBe('release/linux-unpacked')
    const script = read('scripts/release/asar-tamper-check.mjs')
    expect(script).toContain('const dir = resolve(process.argv[2] ?? defaultAppDir(process.platform))')
    expect(script).not.toMatch(/'release\/mac'/)
  })

  it('on a Mac takes a .app as the app itself, or the one .app a folder holds', () => {
    const app = fakeApp()
    const found = { exe: join(app, 'Contents', 'MacOS', PRODUCT_NAME), asar: join(app, 'Contents', 'Resources', 'app.asar') }
    expect(find(app, 'darwin')).toEqual(found)
    expect(find(dirname(app), 'darwin')).toEqual(found)
  })

  it('on a Mac refuses a folder holding more than one .app, naming them, rather than check whichever comes first', () => {
    const app = fakeApp()
    mkdirSync(join(dirname(app), 'Another.app', 'Contents', 'MacOS'), { recursive: true })
    expect(() => find(dirname(app), 'darwin')).toThrow(`More than one .app in ${dirname(app)} (${PRODUCT_NAME}.app, Another.app). Give the path of the one to check`)
    expect(() => find(tempDir('no-app-'), 'darwin')).toThrow(/^No \.app in /)
  })

  it('on Windows finds the same program and archive as before, past the uninstaller', () => {
    const dir = fakeUnpacked('win-unpacked', `${PRODUCT_NAME}.exe`)
    expect(find(dir, 'win32')).toEqual({ exe: join(dir, `${PRODUCT_NAME}.exe`), asar: join(dir, 'resources', 'app.asar') })
  })

  it.skipIf(process.platform === 'win32')('on Linux finds the program by its execute permission, past the sandbox helper and the libraries', () => {
    const dir = fakeUnpacked('linux-unpacked', 'aeterna-crm')
    expect(find(dir, 'linux')).toEqual({ exe: join(dir, 'aeterna-crm'), asar: join(dir, 'resources', 'app.asar') })
  })

  it('goes by the system it runs on unless told another', () => {
    const dir = process.platform === 'darwin' ? fakeApp() : fakeUnpacked('build', process.platform === 'win32' ? `${PRODUCT_NAME}.exe` : 'aeterna-crm')
    expect(find(dir)).toEqual(find(dir, process.platform))
  })
})

describe('where the SBOM finds the archive (scripts/release/sbom.mjs)', () => {
  const pathIn = asarPathIn as (appDir: string) => string

  it('reads an unpacked Windows or Linux build where it always did, <folder>/resources/app.asar', () => {
    const dir = fakeUnpacked('win-unpacked', `${PRODUCT_NAME}.exe`)
    expect(pathIn(dir)).toBe(join(resolve(dir), 'resources', 'app.asar'))
    expect(read('scripts/release/sbom.mjs')).toContain('shippedPackages(asarPathIn(appDir))')
  })

  it('reads a Mac app’s Contents/Resources/app.asar, given the .app or the folder holding it', () => {
    const app = fakeApp()
    expect(pathIn(app)).toBe(join(app, 'Contents', 'Resources', 'app.asar'))
    expect(pathIn(dirname(app))).toBe(join(app, 'Contents', 'Resources', 'app.asar'))
  })

  it('stops, naming the folder, when it holds no archive, or two apps', () => {
    const empty = tempDir('no-archive-')
    expect(() => pathIn(empty)).toThrow(`No app.asar found in ${resolve(empty)}: `)
    expect(() => pathIn(join(empty, 'missing'))).toThrow(`No app.asar found in ${join(resolve(empty), 'missing')}: `)
    const app = fakeApp()
    mkdirSync(join(dirname(app), 'Another.app'))
    expect(() => pathIn(dirname(app))).toThrow(`No app.asar found in ${dirname(app)}: `)
  })
})

describe('the Mac scripts in package.json', () => {
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts

  it('builds on a Mac with dist:mac: typecheck, lint, the production build, the Apple-silicon image signed ad hoc, the app check, the checksums', () => {
    expect(scripts['dist:mac']).toBe(
      'npm run typecheck && npm run lint && electron-vite build && electron-builder --config build/mac-unsigned.yml --mac --arm64 --publish never && node scripts/release/mac-app-check.mjs && npm run release:checksums'
    )
    expect(scripts['release:mac-check']).toBe('node scripts/release/mac-app-check.mjs')
  })

  it('leaves the Windows scripts and the shared release scripts exactly as they were', () => {
    expect(scripts['dist:win']).toBe('npm run build && electron-builder --win --publish never && npm run release:checksums')
    expect(scripts['dist:win:linux']).toBe('node scripts/release/build-win-on-linux.mjs')
    expect(scripts['dist:unpack']).toBe('electron-vite build && electron-builder --dir --publish never')
    expect(scripts['release:checksums']).toBe('node scripts/release/checksums.mjs release')
  })
})
