#!/usr/bin/env node
/**
 * Builds the Mac app for Apple silicon on Linux, unsigned, for one codesign on the Mac:
 *
 *   npm run dist:mac:linux                 (node scripts/release/build-mac-on-linux.mjs)
 *     --skip-build    use the out/ folder as it is (npx electron-vite build already run)
 *     --keep-stage    leave release/.mac-stage behind to look at
 *
 * On a Mac, npm run dist:mac builds the disk image and signs it ad hoc, and
 * this script refuses to run there. It is for trying the app before then.
 * Linux can put the whole .app together, but it can't sign it (codesign is
 * part of macOS) or make a disk image (so is hdiutil).
 *
 * Like build-win-on-linux.mjs it never touches node_modules. It stages a copy
 * of the project in release/.mac-stage (out/, build/, package.json, and
 * node_modules as hard links, or symlinks when the disk refuses them),
 * replaces the database module in the copy with its ready-made Mac arm64
 * build fetched by prebuild-install (--runtime electron --target <Electron's
 * version> --platform darwin --arch arm64), and runs electron-builder --mac
 * dir --arm64 there with npmRebuild off. electron-builder downloads
 * Electron's Mac build as a zip, unpacks it, packs the app, writes the
 * third-party notices and sets the fuses. It signs nothing: off a Mac it
 * skips signing, and resetAdHocDarwinSignature is off for this run, because
 * that step starts whatever "codesign" is on PATH.
 *
 * Then it checks the result by reading its files: mac-app-check.mjs (the
 * program and the database module are arm64 builds, the fuses, Info.plist,
 * the archive's hash, the notices), that every Mach-O file in the app is for
 * arm64 alone, and that the module in the real node_modules is the Linux
 * build it was, to the byte (its SHA-256 before and after). It packs the app
 * as "<product> <version> arm64 unsigned.tar.gz" in release/, with a .sha256
 * beside it, and prints the lines to run on the Mac.
 *
 * The app does not start as it leaves here. Setting the fuses changes the
 * Electron Framework after Electron's own build signed it, and Apple silicon
 * runs nothing whose signature fails. One ad hoc codesign on the Mac puts
 * that right. The script prints those lines and never runs them.
 *
 * It starts three programs and no other (run() refuses the rest): npx, for
 * electron-vite and electron-builder; this Node, for prebuild-install; and
 * /usr/bin/tar. It starts no signing tool, no program it downloaded and no
 * Mac program. What it downloads, Electron's zip and the module, is data it
 * copies and reads.
 */
import { spawnSync } from 'node:child_process'
import { closeSync, cpSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describeBinary } from './binary-arch.mjs'
import { sha256 } from './checksums.mjs'
import { macAppProblems, macSdkLine } from './mac-app-check.mjs'

// Under Electron's own Node (as the tests run), fs treats .asar files as folders; read them as plain files.
process.noAsar = true

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MODULE = 'better-sqlite3-multiple-ciphers'
const MODULE_NODE = join('build', 'Release', 'better_sqlite3.node')
/** The system's own tar, by its full path, never one found on PATH. */
export const TAR = '/usr/bin/tar'
/** The only programs this script starts. */
export const PROGRAMS = Object.freeze(['npx', process.execPath, TAR])
const flags = new Set(process.argv.slice(2))

/** @param {string} text */
const say = (text) => console.log(`\n▶ ${text}`)
/** @param {string} text @returns {never} */
const fail = (text) => {
  console.error(`\n✖ ${text}`)
  process.exit(1)
}
/** @param {number} bytes */
const megabytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`

/** @typedef {ReturnType<typeof describeBinary>} BinaryKind */

/**
 * Why the module prebuild-install fetched can't go in the app, or null when it is a Mac build for arm64 alone (P9.62c).
 * @param {BinaryKind} kind what describeBinary makes of it
 * @returns {string | null}
 */
export function fetchedModuleProblem(kind) {
  return kind?.format === 'macho' && kind.archs.join() === 'arm64' ? null : `The fetched module is ${JSON.stringify(kind)}, not a Mac arm64 build`
}

/**
 * What is wrong with the database module in the real node_modules after the build (P9.62c): it must still be the
 * Linux build it was, to the byte.
 * @param {string} before its SHA-256 before the project was staged
 * @param {string} after its SHA-256 after the app was packaged
 * @param {BinaryKind} kind what describeBinary makes of it now
 * @returns {string[]}
 */
export function realModuleProblems(before, after, kind) {
  /** @type {string[]} */
  const problems = []
  if (kind?.format !== 'elf') problems.push(`The module in node_modules is no longer the Linux build: ${JSON.stringify(kind)}`)
  if (after !== before) problems.push(`The module in node_modules changed during the build: its SHA-256 was ${before} and is ${after}`)
  return problems
}

/**
 * Why this script won't run on a system; null on Linux, where it does.
 * @param {string} platform
 * @returns {string | null}
 */
export function refusal(platform) {
  if (platform === 'linux') return null
  if (platform === 'darwin') return 'This script builds the Mac app on Linux, unsigned. On a Mac, run npm run dist:mac: it builds the disk image and signs it ad hoc.'
  return 'This script builds the Mac app on Linux only (electron-builder builds no Mac app on Windows). Build it on Linux, or on a Mac with npm run dist:mac.'
}

/**
 * prebuild-install's arguments: the database module's ready-made build for Electron on Apple silicon.
 * @param {string} prebuildInstall  the path of prebuild-install's bin.js
 * @param {string} electronVersion
 * @returns {string[]}
 */
export function prebuildArgs(prebuildInstall, electronVersion) {
  return [prebuildInstall, '--runtime', 'electron', '--target', electronVersion, '--platform', 'darwin', '--arch', 'arm64', '--verbose']
}

/**
 * electron-builder's arguments: the app folder alone (a disk image needs a Mac), for arm64, from the staging copy.
 * @param {{ repo: string, stage: string, releaseDir: string }} where  full paths
 * @returns {string[]}
 */
export function builderArgs({ repo, stage, releaseDir }) {
  return [
    'electron-builder', '--mac', 'dir', '--arm64', '--publish', 'never',
    '--projectDir', stage,
    '--config', join(stage, 'electron-builder.yml'),
    '-c.npmRebuild=false',
    '-c.mac.notarize=false',
    // After setting the fuses, @electron/fuses would start "codesign" from PATH to sign the app again. Linux has
    // none, so the build would stop; and nothing here may sign. The owner does it on the Mac, with Apple's own.
    '-c.electronFuses.resetAdHocDarwinSignature=false',
    // The third-party notices (electron-builder.yml's afterPack): electron-builder finds a hook path that starts with
    // "." from the folder it runs in, and the staging copy holds neither scripts/ nor the src/ the notices read.
    `-c.afterPack=${join(repo, 'scripts', 'release', 'notices.mjs')}`,
    `-c.directories.output=${releaseDir}`
  ]
}

/**
 * The packed app's file name: unsigned, as it leaves Linux.
 * @param {string} productName
 * @param {string} version
 * @returns {string}
 */
export function tarballName(productName, version) {
  return `${productName} ${version} arm64 unsigned.tar.gz`
}

/**
 * tar's arguments: the .app alone, from the folder it was built in, so that it unpacks as "<product>.app". tar keeps
 * the frameworks' symlinks and each file's execute permission.
 * @param {string} tarball  where to write it
 * @param {string} appDir  the folder holding the .app
 * @param {string} productName
 * @returns {string[]}
 */
export function tarArgs(tarball, appDir, productName) {
  return ['-czf', tarball, '-C', appDir, `${productName}.app`]
}

/**
 * What to do with the packed app on the Mac. Printed, and nothing more: this script runs none of it.
 * @param {string} productName
 * @param {string} tarball  the packed app's file name
 * @returns {string[]}
 */
export function ownerSteps(productName, tarball) {
  const app = `"${productName}.app"`
  return [
    'On the Mac, in Terminal, in the folder holding the two files:',
    `  shasum -a 256 -c "${tarball}.sha256"`,
    `  tar -xzf "${tarball}"`,
    `  xattr -cr ${app} && codesign --force --deep --sign - ${app} && codesign --verify --deep --strict ${app}`,
    `Then move ${productName}.app to Applications and open it.`,
    'Until the last of those lines has run, macOS stops the app as it starts: setting the fuses changed the Electron Framework after it was signed.',
    'Every new build needs the same lines again.'
  ]
}

/**
 * Every regular file under a folder; symlinks are not followed, so a framework's files come once, where they really are.
 * @param {string} dir
 * @returns {string[]}
 */
function filesIn(dir) {
  /** @type {string[]} */
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...filesIn(path))
    else if (entry.isFile()) found.push(path)
  }
  return found
}

/**
 * Every Mach-O file in a built app and the processors it is for, read from each file's first bytes.
 * @param {string} appPath
 * @returns {{ path: string, archs: string[] }[]}  each path from the app's folder, with forward slashes, in order
 */
export function machOFiles(appPath) {
  const head = Buffer.alloc(4096)
  /** @type {{ path: string, archs: string[] }[]} */
  const found = []
  for (const file of filesIn(appPath).sort()) {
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
      // Not a program: a file whose first bytes only look like the start of one.
    }
    if (kind?.format === 'macho') found.push({ path: relative(appPath, file).split(sep).join('/'), archs: kind.archs })
  }
  return found
}

/**
 * Runs one of this script's three programs in the repository, showing the command first; stops the build when it fails.
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [opts]
 */
function run(command, args, opts = {}) {
  const shown = [command, ...args].join(' ')
  if (!PROGRAMS.includes(command)) fail(`${command} is not a program this script starts: ${shown}`)
  console.log(`$ ${shown}`)
  const r = spawnSync(command, args, { stdio: 'inherit', cwd: root, ...opts, env: { ...process.env, ...(opts.env ?? {}) } })
  if (r.error) fail(`${shown}: ${r.error.message}`)
  if (r.status !== 0) fail(`${shown} ended with exit code ${r.status}`)
}

/** Copies a tree with hard links (instant, no space), falling back to symlinks per entry if the disk refuses. @param {string} from @param {string} to */
function linkTree(from, to) {
  mkdirSync(to, { recursive: true })
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const src = join(from, entry.name)
    const dst = join(to, entry.name)
    if (entry.isSymbolicLink()) symlinkSync(readlinkSync(src), dst)
    else if (entry.isDirectory()) linkTree(src, dst)
    else {
      try {
        linkSync(src, dst)
      } catch {
        symlinkSync(src, dst)
      }
    }
  }
}

async function main() {
  const refused = refusal(process.platform)
  if (refused) fail(refused)
  const nodeModules = realpathSync(join(root, 'node_modules'))
  /** @type {{ version: string, productName: string }} */
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  // Read as text, as mac-app-check.mjs does: js-yaml is in node_modules only because another package needs it.
  const appId = /^appId:\s*(\S+)/m.exec(readFileSync(join(root, 'electron-builder.yml'), 'utf8'))?.[1]
  if (!appId) fail('electron-builder.yml names no appId')
  /** @type {string} */
  const electronVersion = JSON.parse(readFileSync(join(nodeModules, 'electron', 'package.json'), 'utf8')).version
  /** @type {string} */
  const moduleVersion = JSON.parse(readFileSync(join(nodeModules, MODULE, 'package.json'), 'utf8')).version
  const releaseDir = join(root, 'release')
  const stage = join(releaseDir, '.mac-stage')
  const realModule = join(nodeModules, MODULE, MODULE_NODE)
  if (!existsSync(realModule)) fail(`${realModule} is missing: run npm ci first`)
  const realBefore = await sha256(realModule)
  console.log(`${pkg.productName} ${pkg.version} · Electron ${electronVersion} · ${MODULE} ${moduleVersion}`)

  if (!flags.has('--skip-build')) {
    say('Building the app (electron-vite)')
    run('npx', ['electron-vite', 'build'])
  }
  for (const f of ['out/main/index.js', 'out/preload/index.js', 'out/renderer/index.html']) {
    if (!existsSync(join(root, f))) fail(`${f} is missing: run npx electron-vite build first`)
  }

  say(`Staging a copy of the project in ${stage}`)
  rmSync(stage, { recursive: true, force: true })
  mkdirSync(stage, { recursive: true })
  for (const f of ['package.json', 'package-lock.json', 'electron-builder.yml']) {
    if (existsSync(join(root, f))) cpSync(join(root, f), join(stage, f))
  }
  cpSync(join(root, 'out'), join(stage, 'out'), { recursive: true })
  cpSync(join(root, 'build'), join(stage, 'build'), { recursive: true })
  linkTree(nodeModules, join(stage, 'node_modules'))
  // The native module is a real copy, so nothing written to it can reach the shared files.
  const stagedModule = join(stage, 'node_modules', MODULE)
  rmSync(stagedModule, { recursive: true, force: true })
  cpSync(join(nodeModules, MODULE), stagedModule, { recursive: true, dereference: true })
  rmSync(join(stagedModule, 'build'), { recursive: true, force: true })

  say(`Fetching the Mac arm64 build of ${MODULE} for Electron ${electronVersion}`)
  const prebuildInstall = join(nodeModules, 'prebuild-install', 'bin.js')
  if (!existsSync(prebuildInstall)) fail('prebuild-install is not installed (it comes with the database module)')
  run(process.execPath, prebuildArgs(prebuildInstall, electronVersion), { cwd: stagedModule, env: { npm_config_build_from_source: '' } })
  const fetched = join(stagedModule, MODULE_NODE)
  if (!existsSync(fetched)) fail(`prebuild-install left no ${MODULE_NODE} in the staging copy`)
  const fetchedProblem = fetchedModuleProblem(describeBinary(readFileSync(fetched)))
  if (fetchedProblem) fail(fetchedProblem)
  console.log(`${MODULE_NODE}: Mac arm64, ${statSync(fetched).size.toLocaleString('en-GB')} bytes`)

  say('Packaging the Mac app (electron-builder, unsigned, no disk image)')
  run('npx', builderArgs({ repo: root, stage, releaseDir }), { cwd: stage, env: { CSC_IDENTITY_AUTO_DISCOVERY: 'false' } })

  say('Checking the app')
  const appDir = join(releaseDir, 'mac-arm64')
  const app = join(appDir, `${pkg.productName}.app`)
  if (!existsSync(app)) fail(`No app at ${app}`)
  // By its files alone. Asking whether the signature holds is for the Mac (npm run dist:mac), so the check is told
  // 'linux', whatever system this is.
  const problems = macAppProblems(app, { appId, version: pkg.version, productName: pkg.productName }, { platform: 'linux' })
  const machO = machOFiles(app)
  if (machO.length === 0) problems.push('The app holds no Mach-O file')
  for (const file of machO) {
    if (file.archs.join() !== 'arm64') problems.push(`Not for arm64 alone: ${file.path} (${file.archs.join(', ')})`)
  }
  const realAfter = await sha256(realModule)
  problems.push(...realModuleProblems(realBefore, realAfter, describeBinary(readFileSync(realModule))))
  if (problems.length) fail(problems.join('\n  '))
  const appFiles = filesIn(app)
  console.log(`Mac app: no problems (${app}, ${megabytes(appFiles.reduce((sum, file) => sum + statSync(file).size, 0))} in ${appFiles.length.toLocaleString('en-GB')} files)`)
  console.log(`Mach-O files: ${machO.length}, each for arm64 alone`)
  // Which macOS SDK the program files record, beside Info.plist's DTSDKName (P9.62d): a record, not a check.
  console.log(macSdkLine(app, pkg.productName))
  console.log(`node_modules still holds the Linux build of ${MODULE} (untouched, SHA-256 ${realAfter})`)

  say('Packing the app')
  const tarball = tarballName(pkg.productName, pkg.version)
  const packed = join(releaseDir, tarball)
  run(TAR, tarArgs(packed, appDir, pkg.productName))
  const hash = await sha256(packed)
  writeFileSync(`${packed}.sha256`, `${hash}  ${tarball}\n`)

  if (!flags.has('--keep-stage')) rmSync(stage, { recursive: true, force: true })
  console.log(`\n✔ ${packed} (${megabytes(statSync(packed).size)})\n  SHA-256 ${hash}, also in ${tarball}.sha256\n  Unsigned: it will not start on a Mac until it is signed there.\n`)
  console.log(ownerSteps(pkg.productName, tarball).join('\n'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
