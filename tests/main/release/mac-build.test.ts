/**
 * The release domain: the Mac app (block 9G, OD-132; docs/06_Plan.md P9.62). scripts/release/mac-app-check.mjs judges
 * a built .app by reading its files, so a made-up one of plain files stands in for it here: nothing in this file needs
 * a Mac, runs a Mac program or signs anything. The tamper check and the SBOM find the app in a Mac's layout as well as
 * in Windows' and Linux's (P9.62a). scripts/release/build-mac-on-linux.mjs builds the app on Linux, unsigned (P9.62b):
 * its commands are pinned here, and that it starts no signing tool; the build itself is run by hand, once a branch.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { APP_ID, PRODUCT_NAME } from '@shared/product'
// @ts-expect-error — a plain .mjs script
import { defaultAppDir, findApp } from '../../../scripts/release/asar-tamper-check.mjs'
// @ts-expect-error — a plain .mjs script
import { builderArgs, fetchedModuleProblem, machOFiles, ownerSteps, prebuildArgs, PROGRAMS, realModuleProblems, refusal, TAR, tarArgs, tarballName } from '../../../scripts/release/build-mac-on-linux.mjs'
// @ts-expect-error — a plain .mjs script
import { SENTINEL } from '../../../scripts/release/fuses.mjs'
// @ts-expect-error — a plain .mjs script
import { asarHeaderHash, macAppProblems, machoSdk, machOUnder, macSdkLine, plistProblems } from '../../../scripts/release/mac-app-check.mjs'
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

describe('every program file in the Mac app is Apple silicon (P9.72d, M-182)', () => {
  const HELPER = `Contents/Frameworks/${PRODUCT_NAME} Helper (Renderer).app/Contents/MacOS/${PRODUCT_NAME} Helper (Renderer)`
  const DYLIB = 'Contents/Frameworks/Electron Framework.framework/Versions/A/Libraries/libffmpeg.dylib'
  const NODE = 'Contents/Resources/app.asar.unpacked/node_modules/other/build/Release/other.node'
  const put = (app: string, path: string, data: Buffer): void => {
    mkdirSync(dirname(join(app, path)), { recursive: true })
    writeFileSync(join(app, path), data)
  }
  /** A file holding the start of a Mac program for each processor given (a "universal" file). */
  const fat = (...cpus: ('arm64' | 'x64')[]): Buffer => {
    const head = Buffer.alloc(8 + cpus.length * 20)
    head.writeUInt32BE(0xcafebabe, 0)
    head.writeUInt32BE(cpus.length, 4)
    cpus.forEach((cpu, i) => head.writeUInt32BE(cpu === 'arm64' ? 0x0100000c : 0x01000007, 8 + i * 20))
    return head
  }

  it('passes an app whose helpers, libraries and modules are all for arm64 alone', () => {
    const app = fakeApp()
    put(app, HELPER, macho('arm64'))
    put(app, DYLIB, macho('arm64'))
    put(app, NODE, macho('arm64'))
    put(app, 'Contents/Frameworks/Squirrel.framework/Versions/A/Squirrel', fat('arm64'))
    expect(problems(app)).toEqual([])
  })

  it('names a library for Intel, a helper for Intel and Apple silicon both, and a module for Intel', () => {
    const app = fakeApp()
    put(app, DYLIB, macho('x64'))
    put(app, HELPER, fat('x64', 'arm64'))
    put(app, NODE, macho('x64'))
    expect(problems(app)).toEqual([
      `A program file is not for arm64 alone (x64, arm64): ${HELPER}`,
      `A program file is not for arm64 alone (x64): ${DYLIB}`,
      `A program file is not for arm64 alone (x64): ${NODE}`
    ])
  })

  it('names the program and the database module once each, by their own checks', () => {
    expect(problems(fakeApp({ program: 'x64', module: 'x64' }))).toEqual([
      `The app's program is Mach-O x64, wanted Mach-O arm64: ${PROGRAM}`,
      `The database module is Mach-O x64, wanted Mach-O arm64: Contents/Resources/app.asar.unpacked/${MODULE}`
    ])
  })

  it('reads only Mach-O files under Contents/: a Windows program, a text file, a Java class and anything beside Contents/ are not judged', () => {
    const app = fakeApp()
    const pe = Buffer.alloc(0x100)
    pe.writeUInt16LE(0x5a4d, 0)
    pe.writeUInt32LE(0x80, 0x3c)
    pe.writeUInt32LE(0x00004550, 0x80)
    pe.writeUInt16LE(0x8664, 0x84)
    put(app, 'Contents/Resources/setup.exe', pe)
    put(app, 'Contents/Resources/readme.txt', Buffer.from('not a program'))
    put(app, 'Contents/Resources/Odd.class', Buffer.from('cafebabe0000ffff', 'hex'))
    // Beside Contents/ and beside the app: the walk starts at Contents/, so neither is read.
    put(app, 'stray-intel-program', macho('x64'))
    writeFileSync(join(dirname(app), 'beside-the-app.dylib'), macho('x64'))
    expect(problems(app)).toEqual([])
    expect(machOUnder(join(app, 'Contents')).map((file: { path: string }) => file.path)).toEqual([
      'Frameworks/Electron Framework.framework/Electron Framework',
      `MacOS/${PRODUCT_NAME}`,
      `Resources/app.asar.unpacked/${MODULE}`
    ])
  })

  it.skipIf(process.platform === 'win32')('follows no symbolic link, so a framework reached twice is judged once, where it is', () => {
    const app = fakeApp()
    put(app, DYLIB, macho('x64'))
    symlinkSync('A', join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/Current'))
    expect(problems(app)).toEqual([`A program file is not for arm64 alone (x64): ${DYLIB}`])
  })

  it('finds nothing under a folder that is not there', () => {
    expect(machOUnder(join(tempDir('mac-app-'), 'missing', 'Contents'))).toEqual([])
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

/** A 64-bit arm64 Mach-O header with one load command: LC_BUILD_VERSION (0x32) or LC_VERSION_MIN_MACOSX (0x24). */
function machoWithSdk(sdk: number, minimum: number, cmd = 0x32): Buffer {
  const head = macho('arm64')
  head.writeUInt32LE(1, 16)
  const command = Buffer.alloc(cmd === 0x32 ? 24 : 16)
  command.writeUInt32LE(cmd, 0)
  command.writeUInt32LE(command.length, 4)
  if (cmd === 0x32) {
    command.writeUInt32LE(1, 8) // platform: macOS
    command.writeUInt32LE(minimum, 12)
    command.writeUInt32LE(sdk, 16)
  } else {
    command.writeUInt32LE(minimum, 8)
    command.writeUInt32LE(sdk, 12)
  }
  head.writeUInt32LE(command.length, 20)
  return Buffer.concat([head, command])
}

describe('the macOS SDK the app records (machoSdk, macSdkLine; P9.62d)', () => {
  const SDK_26_2 = 0x001a0200
  const MAC_12 = 0x000c0000

  it('reads the SDK and minimum from a program’s LC_BUILD_VERSION, or from LC_VERSION_MIN_MACOSX', () => {
    expect(machoSdk(machoWithSdk(SDK_26_2, MAC_12))).toEqual({ sdk: '26.2', minimum: '12.0' })
    expect(machoSdk(machoWithSdk(0x000f0500, 0x000b0000, 0x24))).toEqual({ sdk: '15.5', minimum: '11.0' })
    expect(machoSdk(machoWithSdk(0x001b0001, MAC_12))).toEqual({ sdk: '27.0.1', minimum: '12.0' })
  })

  it('reads the arm64 part of a file holding several, and nothing from a file that isn’t a Mac program or records none', () => {
    const slice = machoWithSdk(SDK_26_2, MAC_12)
    const fat = Buffer.alloc(48)
    fat.writeUInt32BE(0xcafebabe, 0)
    fat.writeUInt32BE(2, 4)
    fat.writeUInt32BE(0x01000007, 8) // x64, at an offset holding nothing
    fat.writeUInt32BE(4000, 16)
    fat.writeUInt32BE(0x0100000c, 28) // arm64
    fat.writeUInt32BE(48, 36)
    expect(machoSdk(Buffer.concat([fat, slice]))).toEqual({ sdk: '26.2', minimum: '12.0' })
    expect(machoSdk(macho('arm64'))).toBeNull()
    expect(machoSdk(Buffer.from('not a program at all, just text'))).toBeNull()
    expect(machoSdk(machoWithSdk(SDK_26_2, MAC_12).subarray(0, 40))).toBeNull()
  })

  it('says what the program files record beside Info.plist’s DTSDKName, and which file says what when they differ', () => {
    const app = fakeApp()
    writeFileSync(join(app, PROGRAM), machoWithSdk(SDK_26_2, MAC_12))
    writeFileSync(join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework'), Buffer.concat([machoWithSdk(SDK_26_2, MAC_12), withFuses('00001100')]))
    const info = join(app, 'Contents/Info.plist')
    writeFileSync(info, readFileSync(info, 'utf8').replace('  <dict>', '  <dict>\n    <key>DTSDKName</key>\n    <string>macosx15.5</string>'))
    expect(macSdkLine(app, PRODUCT_NAME)).toBe("Mac app: the program files record the macOS 26.2 SDK (minimum 12.0); Info.plist's DTSDKName says macosx15.5")
    writeFileSync(join(app, 'Contents/Frameworks/Electron Framework.framework/Electron Framework'), Buffer.concat([machoWithSdk(0x001b0000, MAC_12), withFuses('00001100')]))
    expect(macSdkLine(app, PRODUCT_NAME)).toBe(
      "Mac app: the program records the macOS 26.2 SDK (minimum 12.0) and the Electron Framework the macOS 27.0 SDK (minimum 12.0); Info.plist's DTSDKName says macosx15.5"
    )
    // A record, not a check: the app's problems are the same either way.
    expect(problems(app)).toEqual([])
  })

  it('is printed by both builds after "no problems"', () => {
    expect(read('scripts/release/mac-app-check.mjs')).toContain("  console.log('Mac app: no problems')\n  console.log(macSdkLine(app, pkg.productName))")
    expect(read('scripts/release/build-mac-on-linux.mjs')).toContain('console.log(macSdkLine(app, pkg.productName))')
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
    // P9.62d: then the SDK line, a record that never fails the check (the made-up program records none).
    expect(run(fakeApp())).toEqual({ status: 0, out: "Mac app: no problems\nMac app: the program files record no SDK; Info.plist's DTSDKName says missing\n" })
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

  it('takes resources/app.asar first when a folder holds both it and Contents/Resources/app.asar (P9.62c)', () => {
    const dir = fakeUnpacked('both', `${PRODUCT_NAME}.exe`)
    mkdirSync(join(dir, 'Contents', 'Resources'), { recursive: true })
    writeFileSync(join(dir, 'Contents', 'Resources', 'app.asar'), asar({ size: 32, unpacked: true }))
    expect(pathIn(dir)).toBe(join(resolve(dir), 'resources', 'app.asar'))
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

describe('the Linux-hosted Mac build (scripts/release/build-mac-on-linux.mjs)', () => {
  const script = read('scripts/release/build-mac-on-linux.mjs')
  /** The script without its comments: what it does, not what it says. */
  const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const tarball = `${PRODUCT_NAME} 5.1.0 arm64 unsigned.tar.gz`

  it('runs on Linux only, and sends a Mac to dist:mac', () => {
    expect(refusal('linux')).toBeNull()
    expect(refusal('darwin')).toContain('On a Mac, run npm run dist:mac')
    expect(refusal('win32')).toContain('on Linux only')
    expect(code).toContain('const refused = refusal(process.platform)\n  if (refused) fail(refused)')
  })

  it('fetches the database module’s Mac arm64 build for this Electron into a staging copy of its own, never into node_modules', () => {
    expect(prebuildArgs('/x/prebuild-install/bin.js', '42.11.18')).toEqual(['/x/prebuild-install/bin.js', '--runtime', 'electron', '--target', '42.11.18', '--platform', 'darwin', '--arch', 'arm64', '--verbose'])
    expect(code).toContain('run(process.execPath, prebuildArgs(prebuildInstall, electronVersion), { cwd: stagedModule,')
    expect(code).toContain("const stage = join(releaseDir, '.mac-stage')")
    expect(script).not.toContain('.win-stage')
    expect(code).toContain('The module in node_modules is no longer the Linux build')
    expect(code).toContain('The module in node_modules changed during the build')
  })

  it('takes a fetched module only when it is a Mac build for arm64 alone (P9.62c)', () => {
    const problem = fetchedModuleProblem as (kind: { format: string; archs: string[] } | null) => string | null
    expect(problem({ format: 'macho', archs: ['arm64'] })).toBeNull()
    for (const kind of [{ format: 'macho', archs: ['x64'] }, { format: 'macho', archs: ['x64', 'arm64'] }, { format: 'elf', archs: ['x64'] }, { format: 'pe', archs: ['arm64'] }, null]) {
      expect(problem(kind)).toBe(`The fetched module is ${JSON.stringify(kind)}, not a Mac arm64 build`)
    }
    expect(code).toContain('const fetchedProblem = fetchedModuleProblem(describeBinary(readFileSync(fetched)))\n  if (fetchedProblem) fail(fetchedProblem)')
  })

  it('names a real module that is no longer the Linux build, or whose SHA-256 changed between staging and packaging (P9.62c)', () => {
    const problems = realModuleProblems as (before: string, after: string, kind: { format: string; archs: string[] } | null) => string[]
    const elf = { format: 'elf', archs: ['x64'] }
    const mac = { format: 'macho', archs: ['arm64'] }
    expect(problems('a'.repeat(64), 'a'.repeat(64), elf)).toEqual([])
    expect(problems('a'.repeat(64), 'b'.repeat(64), elf)).toEqual([`The module in node_modules changed during the build: its SHA-256 was ${'a'.repeat(64)} and is ${'b'.repeat(64)}`])
    expect(problems('a'.repeat(64), 'b'.repeat(64), mac)).toEqual([
      `The module in node_modules is no longer the Linux build: ${JSON.stringify(mac)}`,
      `The module in node_modules changed during the build: its SHA-256 was ${'a'.repeat(64)} and is ${'b'.repeat(64)}`
    ])
    expect(problems('a'.repeat(64), 'a'.repeat(64), null)).toEqual(['The module in node_modules is no longer the Linux build: null'])
    // main() takes the hash before it stages anything and again after electron-builder has packaged the app, then reports both checks.
    const before = code.indexOf('const realBefore = await sha256(realModule)')
    const after = code.indexOf('const realAfter = await sha256(realModule)')
    expect(before).toBeGreaterThan(-1)
    expect(before).toBeLessThan(code.indexOf('linkTree(nodeModules,'))
    expect(after).toBeGreaterThan(code.indexOf("run('npx', builderArgs("))
    expect(code).toContain('problems.push(...realModuleProblems(realBefore, realAfter, describeBinary(readFileSync(realModule))))')
    expect(code.indexOf('realModuleProblems(realBefore')).toBeLessThan(code.indexOf("if (problems.length) fail(problems.join('\\n  '))"))
  })

  it('packages the app folder for arm64 alone, unsigned, with the fuse step kept from signing and the notices hook by its full path', () => {
    const where = { repo: ROOT, stage: join(ROOT, 'release', '.mac-stage'), releaseDir: join(ROOT, 'release') }
    const args = builderArgs(where) as string[]
    expect(args).toEqual([
      'electron-builder', '--mac', 'dir', '--arm64', '--publish', 'never',
      '--projectDir', where.stage,
      '--config', join(where.stage, 'electron-builder.yml'),
      '-c.npmRebuild=false',
      '-c.mac.notarize=false',
      '-c.electronFuses.resetAdHocDarwinSignature=false',
      `-c.afterPack=${join(ROOT, 'scripts', 'release', 'notices.mjs')}`,
      `-c.directories.output=${where.releaseDir}`
    ])
    expect(isAbsolute((args.find((arg) => arg.startsWith('-c.afterPack=')) ?? '').slice('-c.afterPack='.length))).toBe(true)
    expect(code).toContain("run('npx', builderArgs({ repo: root, stage, releaseDir }), { cwd: stage, env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })")
    // Only this run turns the fuse step's re-signing off: on a Mac, electron-builder.yml still asks for it.
    expect(read('electron-builder.yml')).toMatch(/^ {2}resetAdHocDarwinSignature: true\b/m)
  })

  it('judges the app by its files alone, and wants every Mach-O file in it for arm64 and nothing else', () => {
    expect(code).toContain("macAppProblems(app, { appId, version: pkg.version, productName: pkg.productName }, { platform: 'linux' })")
    expect(code).toContain("if (file.archs.join() !== 'arm64') problems.push(`Not for arm64 alone: ${file.path} (${file.archs.join(', ')})`)")
    const app = fakeApp({ program: 'x64' })
    // The start of a file that is no program (a Java class begins as a many-processor Mac file does).
    writeFileSync(join(app, 'Contents', 'Resources', 'Odd.class'), Buffer.from('cafebabe0000ffff', 'hex'))
    // A framework's binary is reached through a symlink as well; it is listed once, where it really is.
    if (process.platform !== 'win32') symlinkSync('Electron Framework.framework', join(app, 'Contents', 'Frameworks', 'Current'))
    expect(machOFiles(app)).toEqual([
      { path: 'Contents/Frameworks/Electron Framework.framework/Electron Framework', archs: ['arm64'] },
      { path: `Contents/MacOS/${PRODUCT_NAME}`, archs: ['x64'] },
      { path: `Contents/Resources/app.asar.unpacked/${MODULE}`, archs: ['arm64'] }
    ])
  })

  it('packs the app with the system’s own tar, names it unsigned, and writes its SHA-256 beside it', () => {
    expect(TAR).toBe('/usr/bin/tar')
    expect(tarballName(PRODUCT_NAME, '5.1.0')).toBe(tarball)
    expect(tarArgs('/r/app.tar.gz', '/r/mac-arm64', PRODUCT_NAME)).toEqual(['-czf', '/r/app.tar.gz', '-C', '/r/mac-arm64', `${PRODUCT_NAME}.app`])
    expect(code).toContain('run(TAR, tarArgs(packed, appDir, pkg.productName))')
    expect(code).toContain('writeFileSync(`${packed}.sha256`, `${hash}  ${tarball}\\n`)')
  })

  it('starts npx, this Node and /usr/bin/tar and nothing else: no signing tool, whatever is on PATH', () => {
    expect(PROGRAMS).toEqual(['npx', process.execPath, '/usr/bin/tar'])
    expect(Object.isFrozen(PROGRAMS)).toBe(true)
    // One place starts a program, and it refuses a program that is not one of the three before it does.
    // (A bare name: the one import below is all the script takes from child_process, and a pattern's own .exec( starts nothing.)
    expect(code.match(/child_process/g)).toHaveLength(1)
    expect(code).toContain("import { spawnSync } from 'node:child_process'")
    expect(code.match(/(?<![.\w])(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\(/g)).toEqual(['spawnSync('])
    expect(code).toMatch(/if \(!PROGRAMS\.includes\(command\)\) fail\([^\n]*\n\s*console\.log\([^\n]*\n\s*const r = spawnSync\(command, args,/)
    expect([...code.matchAll(/(?<!function )\brun\(([^,()]+),/g)].map((call) => call[1])).toEqual(["'npx'", 'process.execPath', "'npx'", 'TAR'])
    // codesign is named in the lines printed for the owner and nowhere else in what the script does.
    const outside = code.replace(/export function ownerSteps\([\s\S]*?\n}\n/, '')
    expect(outside).not.toBe(code)
    expect(outside).not.toMatch(/codesign/i)
    expect(script).not.toMatch(/rcodesign/i)
  })

  it('prints the lines to run on the Mac, and runs none of them', () => {
    expect(ownerSteps(PRODUCT_NAME, tarball)).toEqual([
      'On the Mac, in Terminal, in the folder holding the two files:',
      `  shasum -a 256 -c "${tarball}.sha256"`,
      `  tar -xzf "${tarball}"`,
      `  xattr -cr "${PRODUCT_NAME}.app" && codesign --force --deep --sign - "${PRODUCT_NAME}.app" && codesign --verify --deep --strict "${PRODUCT_NAME}.app"`,
      `Then move ${PRODUCT_NAME}.app to Applications and open it.`,
      'Until the last of those lines has run, macOS stops the app as it starts: setting the fuses changed the Electron Framework after it was signed.',
      'Every new build needs the same lines again.'
    ])
    // Defined once and used once, to print.
    expect(code.match(/\bownerSteps\(/g)).toHaveLength(2)
    expect(code).toContain("console.log(ownerSteps(pkg.productName, tarball).join('\\n'))")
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

  it('builds the unsigned app on Linux with dist:mac:linux, a script of its own beside the Windows one', () => {
    expect(scripts['dist:mac:linux']).toBe('node scripts/release/build-mac-on-linux.mjs')
  })

  it('leaves the Windows scripts and the shared release scripts exactly as they were', () => {
    expect(scripts['dist:win']).toBe('npm run build && electron-builder --win --publish never && npm run release:checksums')
    expect(scripts['dist:win:linux']).toBe('node scripts/release/build-win-on-linux.mjs')
    expect(scripts['dist:unpack']).toBe('electron-vite build && electron-builder --dir --publish never')
    expect(scripts['release:checksums']).toBe('node scripts/release/checksums.mjs release')
  })
})
