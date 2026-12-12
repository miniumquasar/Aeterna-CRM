#!/usr/bin/env node
/**
 * Checks a built Mac app (AETERNA CRM.app) by reading its files: is it the
 * Apple-silicon app electron-builder.yml asks for, and will it start?
 *
 *   npm run release:mac-check                      (node scripts/release/mac-app-check.mjs)
 *   node scripts/release/mac-app-check.mjs "release/mac-arm64/AETERNA CRM.app"
 *
 * npm run dist:mac ends with it. It checks that:
 *
 * - the app's program, Contents/MacOS/<productName>, is a Mach-O for arm64
 *   only, and may be executed;
 * - the database module beside app.asar is the Mac arm64 build, and the
 *   archive's index lists it as unpacked;
 * - every other program file under Contents/ (the helper apps, the
 *   frameworks, the .dylib libraries and any other .node module) is a Mach-O
 *   for arm64 only: a file for Intel alone, or for Intel and Apple silicon
 *   both, is named (P9.72d, M-182). Only Mach-O files are judged, and the walk
 *   starts at Contents/, so no other file in or beside the app is read as one;
 * - the fuses in the Electron Framework are as electron-builder.yml asks;
 * - Info.plist names this app and version, macOS 12 or later, a
 *   high-resolution window that runs beside the notch, the business category,
 *   and a SHA-256 for app.asar;
 * - that SHA-256 is the one of app.asar's index as it is on disk. The asar
 *   integrity fuse is on, so with any other the app quits as it starts;
 * - the third-party notices are there and not empty.
 *
 * With no problems it also says which macOS SDK the app was built with, as
 * the program and the Electron Framework record it in their own load
 * commands (LC_BUILD_VERSION), beside the DTSDKName Info.plist gives (P9.62d).
 * The two differ: Electron 42's files record the macOS 26.2 SDK while its
 * Info.plist says macosx15.5, and it is the files' SDK that macOS goes by
 * (the window macOS 26 and 27 draw). The line is a record, not a check, so the
 * day an Electron upgrade moves to the next SDK shows in the build's output.
 *
 * On a Mac it also asks Apple's own codesign whether the signature holds
 * (/usr/bin/codesign --verify --deep --strict). It never signs and never
 * starts the app. Anywhere else nothing is run: every check reads a file, so
 * a Mac app built or unpacked on Linux can be checked there.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { asarEntry } from './asar-tamper-check.mjs'
import { describeBinary } from './binary-arch.mjs'
import { fuseProblems, readFuses } from './fuses.mjs'

// Under Electron's own Node (as the tests run), fs treats .asar files as folders; read them as plain files.
process.noAsar = true

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** The database module's binary, as app.asar's index names it. */
const MODULE_NODE = 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node'
/** The archive, as Info.plist's ElectronAsarIntegrity names it: its place under Contents. */
const ARCHIVE = 'Resources/app.asar'
const CATEGORY = 'public.app-category.business'
const CODESIGN = '/usr/bin/codesign'
/** A SHA-256 as electron-builder writes it into Info.plist. */
const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * @typedef {{ appId: string, version: string, productName: string }} MacApp
 *   What the app must be: electron-builder.yml's appId, and package.json's version and productName.
 * @typedef {(command: string, args: string[]) => { status: number | null, stderr?: unknown, error?: Error }} Run
 *   How codesign is run: spawnSync, or a stand-in in the tests.
 */

/** @param {string} text */
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
/** @param {unknown} value */
const shown = (value) => (value === undefined ? 'missing' : String(value))

/**
 * What a plist's XML gives a key: a string's text, or true or false; undefined when the key isn't there or holds another kind.
 * @param {string} text
 * @param {string} key
 * @returns {string | boolean | undefined}
 */
function plistValue(text, key) {
  const m = new RegExp(`<key>${escaped(key)}</key>\\s*(?:<string>([^<]*)</string>|<(true|false)\\s*/>)`).exec(text)
  if (!m) return undefined
  return m[1] !== undefined ? m[1] : m[2] === 'true'
}

/**
 * The archive's entry in a plist's ElectronAsarIntegrity (its algorithm and hash), or null when it has none.
 * @param {string} text
 * @returns {{ algorithm: string | boolean | undefined, hash: string | boolean | undefined } | null}
 */
function plistIntegrity(text) {
  const all = /<key>ElectronAsarIntegrity<\/key>\s*<dict>([\s\S]*?<\/dict>)\s*<\/dict>/.exec(text)?.[1] ?? ''
  const entry = new RegExp(`<key>${escaped(ARCHIVE)}</key>\\s*<dict>([\\s\\S]*?)</dict>`).exec(all)?.[1]
  if (entry === undefined) return null
  return { algorithm: plistValue(entry, 'algorithm'), hash: plistValue(entry, 'hash') }
}

/** Whether a version such as "12.0" or "13.3.1" is macOS 12.0 or later. @param {string | boolean | undefined} version */
function atLeastMacOS12(version) {
  if (typeof version !== 'string' || !/^\d+(\.\d+)*$/.test(version)) return false
  return Number(version.split('.')[0]) >= 12
}

/**
 * What is wrong with a Mac app's Info.plist, read as XML text; none when it is as the build asks.
 * @param {string} text
 * @param {{ appId: string, version: string }} want
 * @returns {string[]}
 */
export function plistProblems(text, want) {
  const problems = []
  const id = plistValue(text, 'CFBundleIdentifier')
  if (id !== want.appId) problems.push(`Info.plist: CFBundleIdentifier is ${shown(id)}, wanted ${want.appId}`)
  const version = plistValue(text, 'CFBundleShortVersionString')
  if (version !== want.version) problems.push(`Info.plist: CFBundleShortVersionString is ${shown(version)}, wanted ${want.version}`)
  const minimum = plistValue(text, 'LSMinimumSystemVersion')
  if (!atLeastMacOS12(minimum)) problems.push(`Info.plist: LSMinimumSystemVersion is ${shown(minimum)}, wanted 12.0 or later`)
  const sharp = plistValue(text, 'NSHighResolutionCapable')
  if (sharp !== true) problems.push(`Info.plist: NSHighResolutionCapable is ${shown(sharp)}, wanted true`)
  // Compatibility mode keeps a full-screen window below the camera housing; without it the content runs beside the notch.
  if (plistValue(text, 'NSPrefersDisplaySafeAreaCompatibilityMode') === true) problems.push('Info.plist: NSPrefersDisplaySafeAreaCompatibilityMode is true, wanted false or absent')
  const category = plistValue(text, 'LSApplicationCategoryType')
  if (category !== CATEGORY) problems.push(`Info.plist: LSApplicationCategoryType is ${shown(category)}, wanted ${CATEGORY}`)
  const integrity = plistIntegrity(text)
  if (!integrity) problems.push(`Info.plist: ElectronAsarIntegrity has no entry for ${ARCHIVE}`)
  else {
    if (integrity.algorithm !== 'SHA256') problems.push(`Info.plist: ElectronAsarIntegrity's algorithm for ${ARCHIVE} is ${shown(integrity.algorithm)}, wanted SHA256`)
    if (typeof integrity.hash !== 'string' || !SHA256_HEX.test(integrity.hash)) problems.push(`Info.plist: ElectronAsarIntegrity has no SHA-256 hash for ${ARCHIVE}`)
  }
  return problems
}

/**
 * The SHA-256 (hex) Electron checks an archive by: that of its index, the JSON text after the two size pickles
 * (bytes 16 to 16 + its length; the bytes asar-tamper-check's asarEntry parses).
 * @param {Buffer} buf
 * @returns {string}
 */
export function asarHeaderHash(buf) {
  return createHash('sha256')
    .update(buf.subarray(16, 16 + buf.readUInt32LE(12)))
    .digest('hex')
}

/** A file's bytes, or null when it isn't there. @param {string} path @returns {Buffer | null} */
function bytesOf(path) {
  return existsSync(path) && statSync(path).isFile() ? readFileSync(path) : null
}

/** "Mach-O arm64", "ELF x64", or "not a program". @param {Buffer} buf */
function kindOf(buf) {
  const found = describeBinary(buf)
  if (!found) return 'not a program'
  return `${found.format === 'macho' ? 'Mach-O' : found.format === 'pe' ? 'PE' : 'ELF'} ${found.archs.join(', ')}`
}

/**
 * Every Mach-O file under a folder, as paths from that folder with forward slashes, in order, with the
 * processors each is for, read from the file's first bytes with binary-arch.mjs's reader. Symbolic links
 * are not followed: a framework's Versions/Current points at a folder the walk reaches anyway.
 * @param {string} dir
 * @returns {{ path: string, archs: string[] }[]}
 */
export function machOUnder(dir) {
  /** @type {string[]} */
  const files = []
  const walk = (/** @type {string} */ at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  if (existsSync(dir) && statSync(dir).isDirectory()) walk(dir)
  const head = Buffer.alloc(4096)
  /** @type {{ path: string, archs: string[] }[]} */
  const found = []
  for (const file of files.sort()) {
    const fd = openSync(file, 'r')
    let length = 0
    try {
      length = readSync(fd, head, 0, head.length, 0)
    } finally {
      closeSync(fd)
    }
    let kind = null
    try {
      kind = describeBinary(head.subarray(0, length))
    } catch {
      // Not a program: a file whose first bytes only look like the start of one (a Java class begins as a many-processor Mac file does).
    }
    if (kind?.format === 'macho') found.push({ path: relative(dir, file).split(sep).join('/'), archs: kind.archs })
  }
  return found
}

/**
 * What is wrong with a built Mac app, read from its files; none when it is the Apple-silicon app the build asks for.
 * On a Mac (platform 'darwin') codesign is asked to verify it as well; it is never signed here.
 * @param {string} appPath  the .app folder
 * @param {MacApp} want
 * @param {{ platform?: NodeJS.Platform, run?: Run }} [options]
 * @returns {string[]}
 */
export function macAppProblems(appPath, want, { platform = process.platform, run = spawnSync } = {}) {
  /** @type {string[]} */
  const problems = []
  const contents = join(appPath, 'Contents')

  const programPath = join(contents, 'MacOS', want.productName)
  const program = bytesOf(programPath)
  if (!program) problems.push(`The app's program is missing: Contents/MacOS/${want.productName}`)
  else {
    if (kindOf(program) !== 'Mach-O arm64') problems.push(`The app's program is ${kindOf(program)}, wanted Mach-O arm64: Contents/MacOS/${want.productName}`)
    // Windows keeps no execute permission, so a copy unpacked there can't be judged by it.
    if (process.platform !== 'win32' && (statSync(programPath).mode & 0o111) === 0) problems.push(`The app's program may not be executed (no execute permission): Contents/MacOS/${want.productName}`)
  }

  const asar = bytesOf(join(contents, 'Resources', 'app.asar'))
  if (!asar) problems.push('The archive is missing: Contents/Resources/app.asar')
  const moduleNode = bytesOf(join(contents, 'Resources', 'app.asar.unpacked', ...MODULE_NODE.split('/')))
  if (!moduleNode) problems.push(`The database module is missing beside the archive: Contents/Resources/app.asar.unpacked/${MODULE_NODE}`)
  else if (kindOf(moduleNode) !== 'Mach-O arm64') problems.push(`The database module is ${kindOf(moduleNode)}, wanted Mach-O arm64: Contents/Resources/app.asar.unpacked/${MODULE_NODE}`)
  if (asar && asarEntry(asar, MODULE_NODE)?.unpacked !== true) problems.push(`The archive doesn't list the database module as unpacked: ${MODULE_NODE}`)

  // Every other program file: the program and the database module are named above, so they aren't named twice (P9.72d).
  const named = new Set([`MacOS/${want.productName}`, `Resources/app.asar.unpacked/${MODULE_NODE}`])
  for (const file of machOUnder(contents)) {
    if (named.has(file.path) || file.archs.join() === 'arm64') continue
    problems.push(`A program file is not for arm64 alone (${file.archs.join(', ')}): Contents/${file.path}`)
  }

  const framework = bytesOf(join(contents, 'Frameworks', 'Electron Framework.framework', 'Electron Framework'))
  if (!framework) problems.push('The Electron Framework is missing: Contents/Frameworks/Electron Framework.framework/Electron Framework')
  else {
    const read = readFuses(framework)
    if (!read) problems.push('The Electron Framework holds no fuse sentinel')
    else for (const line of fuseProblems(read.fuses)) problems.push(`Fuse ${line}`)
  }

  const plist = bytesOf(join(contents, 'Info.plist'))?.toString('utf8')
  if (plist === undefined) problems.push('Info.plist is missing: Contents/Info.plist')
  else {
    problems.push(...plistProblems(plist, want))
    const recorded = plistIntegrity(plist)?.hash
    if (asar && typeof recorded === 'string' && SHA256_HEX.test(recorded) && recorded !== asarHeaderHash(asar)) {
      problems.push(`Info.plist's SHA-256 for ${ARCHIVE} (${recorded}) is not the archive's (${asarHeaderHash(asar)}): the app would quit as it starts`)
    }
  }

  const notices = bytesOf(join(contents, 'Resources', 'THIRD-PARTY-NOTICES.txt'))
  if (!notices) problems.push('The third-party notices are missing: Contents/Resources/THIRD-PARTY-NOTICES.txt')
  else if (notices.length === 0) problems.push('The third-party notices are empty: Contents/Resources/THIRD-PARTY-NOTICES.txt')

  if (platform === 'darwin') {
    const verified = run(CODESIGN, ['--verify', '--deep', '--strict', appPath])
    if (verified.error) problems.push(`codesign couldn't be run: ${verified.error.message}`)
    else if (verified.status !== 0) problems.push(`codesign doesn't verify the app (exit ${String(verified.status)}): ${String(verified.stderr ?? '').trim()}`)
  }
  return problems
}

/** LC_BUILD_VERSION and LC_VERSION_MIN_MACOSX, the load commands that record the SDK a Mac program was built with. */
const LC_BUILD_VERSION = 0x32
const LC_VERSION_MIN_MACOSX = 0x24
/** The CPU type of arm64 in a Mach-O header. */
const CPU_ARM64 = 0x0100000c

/** A version as Mach-O packs it, xxxx.yy.zz in nibbles, as text: 0x001a0200 is "26.2". @param {number} v */
function packedVersion(v) {
  const parts = [v >>> 16, (v >>> 8) & 0xff, v & 0xff]
  return (parts[2] ? parts : parts.slice(0, 2)).join('.')
}

/**
 * The macOS SDK and minimum a Mac program records in its load commands, read from its bytes (never run):
 * a 64-bit Mach-O file, or the arm64 part of a file holding several. Null when it isn't one or records neither.
 * @param {Buffer} buf
 * @returns {{ sdk: string, minimum: string } | null}
 */
export function machoSdk(buf) {
  let start = 0
  if (buf.length >= 8 && (buf.readUInt32BE(0) === 0xcafebabe || buf.readUInt32BE(0) === 0xcafebabf)) {
    const wide = buf.readUInt32BE(0) === 0xcafebabf
    const size = wide ? 32 : 20
    const n = buf.readUInt32BE(4)
    let found = -1
    for (let i = 0; i < n && 8 + (i + 1) * size <= buf.length; i += 1) {
      const at = 8 + i * size
      if (buf.readUInt32BE(at) === CPU_ARM64) found = wide ? Number(buf.readBigUInt64BE(at + 8)) : buf.readUInt32BE(at + 8)
    }
    if (found < 0) return null
    start = found
  }
  if (start + 32 > buf.length || buf.readUInt32LE(start) !== 0xfeedfacf) return null
  const count = buf.readUInt32LE(start + 16)
  let at = start + 32
  for (let i = 0; i < count && at + 8 <= buf.length; i += 1) {
    const cmd = buf.readUInt32LE(at)
    const size = buf.readUInt32LE(at + 4)
    if (cmd === LC_BUILD_VERSION && at + 20 <= buf.length) return { minimum: packedVersion(buf.readUInt32LE(at + 12)), sdk: packedVersion(buf.readUInt32LE(at + 16)) }
    if (cmd === LC_VERSION_MIN_MACOSX && at + 16 <= buf.length) return { minimum: packedVersion(buf.readUInt32LE(at + 8)), sdk: packedVersion(buf.readUInt32LE(at + 12)) }
    if (size < 8) return null
    at += size
  }
  return null
}

/**
 * The line that says which macOS SDK a built Mac app records: its program's and the Electron Framework's
 * load commands beside Info.plist's DTSDKName (P9.62d). A record, not a check: it never fails the app.
 * @param {string} appPath  the .app folder
 * @param {string} productName
 * @returns {string}
 */
export function macSdkLine(appPath, productName) {
  const contents = join(appPath, 'Contents')
  const sdkOf = (/** @type {string} */ path) => {
    const buf = bytesOf(path)
    const found = buf ? machoSdk(buf) : null
    return found ? `the macOS ${found.sdk} SDK (minimum ${found.minimum})` : 'no SDK'
  }
  const program = sdkOf(join(contents, 'MacOS', productName))
  const framework = sdkOf(join(contents, 'Frameworks', 'Electron Framework.framework', 'Electron Framework'))
  const plist = bytesOf(join(contents, 'Info.plist'))?.toString('utf8')
  const named = plist === undefined ? undefined : plistValue(plist, 'DTSDKName')
  const recorded = program === framework ? `the program files record ${program}` : `the program records ${program} and the Electron Framework ${framework}`
  return `Mac app: ${recorded}; Info.plist's DTSDKName says ${shown(named)}`
}

function main() {
  /** @type {{ version: string, productName: string }} */
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // Read as text: js-yaml is in node_modules only because another package needs it.
  const appId = /^appId:\s*(\S+)/m.exec(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))?.[1]
  if (!appId) {
    console.error('electron-builder.yml names no appId')
    process.exit(1)
  }
  const app = process.argv[2] ? resolve(process.argv[2]) : join(root, 'release', 'mac-arm64', `${pkg.productName}.app`)
  if (!existsSync(app)) {
    console.error(`${app} not found — build it first (npm run dist:mac), or give the .app's path`)
    process.exit(1)
  }
  const problems = macAppProblems(app, { appId, version: pkg.version, productName: pkg.productName })
  if (problems.length) {
    console.error(`${app}:\n  ${problems.join('\n  ')}`)
    process.exit(1)
  }
  console.log('Mac app: no problems')
  console.log(macSdkLine(app, pkg.productName))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
