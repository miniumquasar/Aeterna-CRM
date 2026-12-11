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
 * - the fuses in the Electron Framework are as electron-builder.yml asks;
 * - Info.plist names this app and version, macOS 12 or later, a
 *   high-resolution window that runs beside the notch, the business category,
 *   and a SHA-256 for app.asar;
 * - that SHA-256 is the one of app.asar's index as it is on disk. The asar
 *   integrity fuse is on, so with any other the app quits as it starts;
 * - the third-party notices are there and not empty.
 *
 * On a Mac it also asks Apple's own codesign whether the signature holds
 * (/usr/bin/codesign --verify --deep --strict). It never signs and never
 * starts the app. Anywhere else nothing is run: every check reads a file, so
 * a Mac app built or unpacked on Linux can be checked there.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
