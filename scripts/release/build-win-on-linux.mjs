#!/usr/bin/env node
/**
 * Builds the Windows x64 installer on Linux, for an unsigned test installer:
 *
 *   npm run dist:win:linux                 (node scripts/release/build-win-on-linux.mjs)
 *     --skip-build    use the out/ folder as it is (npx electron-vite build already run)
 *     --keep-stage    leave release/.win-stage behind to look at
 *
 * The database module is native, so a Linux checkout holds its Linux build.
 * This script never touches node_modules: it makes a staging copy of the
 * project in release/.win-stage (out/, build/, package.json, and node_modules
 * as hard links — or symlinks when the disk refuses them), replaces the
 * module in the copy with its ready-made Windows x64 build fetched by
 * prebuild-install (--runtime electron --target <Electron's version>), and
 * runs electron-builder --win there with npmRebuild off and signing off. The
 * exe's icon and version details are edited in place (electron-builder does
 * that in plain JavaScript); the uninstaller, which electron-builder would
 * make by running the installer under Wine, is extracted from it instead by
 * scripts/release/wine-standin.mjs, which stands in for Wine through
 * ELECTRON_BUILDER_WINE_TOOLSET_DIR. The installer lands in release/, as it
 * would on Windows.
 *
 * Then it checks the result: the module electron-builder packed is the Windows
 * build (a PE for x64, listed in app.asar's index as unpacked), the fuses in
 * the packaged exe are as electron-builder.yml asks, the module in the real
 * node_modules is still the Linux build, and SHA256SUMS.txt is written.
 *
 * The result is what a Windows build makes, unsigned: SmartScreen warns on
 * it, as it does on an unsigned installer from the Windows runner.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describeBinary } from './binary-arch.mjs'
import { asarEntry } from './asar-tamper-check.mjs'
import { writeChecksums } from './checksums.mjs'
import { fuseProblems, readFuses } from './fuses.mjs'

process.noAsar = true

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const MODULE = 'better-sqlite3-multiple-ciphers'
const MODULE_NODE = join('build', 'Release', 'better_sqlite3.node')
const flags = new Set(process.argv.slice(2))

/** @param {string} text */
const say = (text) => console.log(`\n▶ ${text}`)
/** @param {string} text @returns {never} */
const fail = (text) => {
  console.error(`\n✖ ${text}`)
  process.exit(1)
}

/**
 * Runs a command in the repository, showing it first; stops the build when it fails.
 * @param {string} command
 * @param {string[]} args
 * @param {import('node:child_process').SpawnSyncOptions} [opts]
 */
function run(command, args, opts = {}) {
  const shown = [command, ...args].join(' ')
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

function main() {
  if (process.platform !== 'linux') fail('This script builds the Windows installer on Linux. On Windows, run npm run dist:win.')
  const nodeModules = realpathSync(join(root, 'node_modules'))
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const electronVersion = JSON.parse(readFileSync(join(nodeModules, 'electron', 'package.json'), 'utf8')).version
  const moduleVersion = JSON.parse(readFileSync(join(nodeModules, MODULE, 'package.json'), 'utf8')).version
  const releaseDir = join(root, 'release')
  const stage = join(releaseDir, '.win-stage')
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

  say(`Fetching the Windows x64 build of ${MODULE} for Electron ${electronVersion}`)
  const prebuildInstall = join(nodeModules, 'prebuild-install', 'bin.js')
  if (!existsSync(prebuildInstall)) fail('prebuild-install is not installed (it comes with the database module)')
  run(process.execPath, [prebuildInstall, '--runtime', 'electron', '--target', electronVersion, '--platform', 'win32', '--arch', 'x64', '--verbose'], {
    cwd: stagedModule,
    env: { npm_config_build_from_source: '' }
  })
  const fetched = join(stagedModule, MODULE_NODE)
  if (!existsSync(fetched)) fail(`prebuild-install left no ${MODULE_NODE} in the staging copy`)
  const fetchedKind = describeBinary(readFileSync(fetched))
  if (fetchedKind?.format !== 'pe' || fetchedKind.archs.join() !== 'x64') fail(`The fetched module is ${JSON.stringify(fetchedKind)}, not a Windows x64 build`)
  console.log(`${MODULE_NODE}: Windows x64, ${statSync(fetched).size.toLocaleString('en-GB')} bytes`)

  say('Packaging the Windows installer (electron-builder, unsigned)')
  // A "Wine" electron-builder accepts: bin/wine (the stand-in), wine-home/ and lib/ must exist.
  const wineDir = join(stage, 'wine-standin')
  mkdirSync(join(wineDir, 'bin'), { recursive: true })
  mkdirSync(join(wineDir, 'wine-home'), { recursive: true })
  mkdirSync(join(wineDir, 'lib'), { recursive: true })
  const wineBin = join(wineDir, 'bin', 'wine')
  writeFileSync(wineBin, `#!/bin/sh\nexec "${process.execPath}" "${join(root, 'scripts', 'release', 'wine-standin.mjs')}" "$@"\n`)
  chmodSync(wineBin, 0o755)
  run('npx', [
    'electron-builder', '--win', '--x64', '--publish', 'never',
    '--projectDir', stage,
    '--config', join(stage, 'electron-builder.yml'),
    '-c.npmRebuild=false',
    '-c.win.signExecutable=false',
    // The third-party notices (electron-builder.yml's afterPack): electron-builder finds a hook path that starts with
    // "." from the folder it runs in, and the staging copy holds neither scripts/ nor the src/ the notices read.
    `-c.afterPack=${join(root, 'scripts', 'release', 'notices.mjs')}`,
    `-c.directories.output=${releaseDir}`
  ], { cwd: stage, env: { ELECTRON_BUILDER_WINE_TOOLSET_DIR: wineDir } })

  say('Checking the build')
  const unpacked = join(releaseDir, 'win-unpacked')
  const asarPath = join(unpacked, 'resources', 'app.asar')
  const exe = join(unpacked, `${pkg.productName}.exe`)
  const installer = join(releaseDir, `${pkg.productName} Setup ${pkg.version}.exe`)
  const problems = []
  const modulePath = `node_modules/${MODULE}/${MODULE_NODE.replace(/\\/g, '/')}`
  const entry = existsSync(asarPath) ? asarEntry(readFileSync(asarPath), modulePath) : null
  if (!entry) problems.push(`app.asar does not list ${modulePath}`)
  else if (!entry.unpacked) problems.push(`${modulePath} is inside app.asar; it must be unpacked for Windows to load it`)
  else console.log(`app.asar lists ${modulePath} (unpacked, ${Number(entry.size).toLocaleString('en-GB')} bytes)`)
  const packedModule = join(unpacked, 'resources', 'app.asar.unpacked', modulePath)
  const packedKind = existsSync(packedModule) ? describeBinary(readFileSync(packedModule)) : null
  if (packedKind?.format !== 'pe' || packedKind.archs.join() !== 'x64') problems.push(`The packaged module is ${JSON.stringify(packedKind)}, not a Windows x64 build`)
  else console.log(`${packedModule}: Windows x64`)
  const exeKind = existsSync(exe) ? describeBinary(readFileSync(exe)) : null
  if (exeKind?.format !== 'pe' || exeKind.archs.join() !== 'x64') problems.push(`${exe} is ${JSON.stringify(exeKind)}, not a Windows x64 program`)
  else if (!readFileSync(exe).includes(Buffer.from(pkg.productName, 'utf16le'))) problems.push(`${exe} has no version details naming ${pkg.productName}: the resource editing did not happen`)
  else console.log(`${exe}: Windows x64, version details name ${pkg.productName}`)
  const fuses = exeKind ? readFuses(readFileSync(exe)) : null
  if (!fuses) problems.push('No Electron fuses found in the packaged exe')
  else {
    const wrong = fuseProblems(fuses.fuses)
    if (wrong.length) problems.push(`Fuses not as electron-builder.yml asks: ${wrong.join('; ')}`)
    else console.log(`Fuses in ${exe}: ${Object.entries(fuses.fuses).map(([k, v]) => `${k}=${v}`).join(', ')}`)
  }
  const realModule = join(nodeModules, MODULE, MODULE_NODE)
  const realKind = describeBinary(readFileSync(realModule))
  if (realKind?.format !== 'elf') problems.push(`The module in node_modules is no longer the Linux build: ${JSON.stringify(realKind)}`)
  else console.log(`node_modules still holds the Linux build of ${MODULE} (untouched)`)
  if (!existsSync(installer)) problems.push(`No installer at ${installer}`)
  else console.log(`Installer: ${installer} (${(statSync(installer).size / 1024 / 1024).toFixed(1)} MB)`)
  if (problems.length) fail(problems.join('\n  '))

  say('Writing SHA256SUMS.txt')
  writeChecksums(releaseDir).then((lines) => {
    console.log(lines.join('\n'))
    if (!flags.has('--keep-stage')) rmSync(stage, { recursive: true, force: true })
    console.log(`\n✔ ${installer}\n  Unsigned (SmartScreen will warn), as a Windows build without a certificate is. docs/RELEASING.md has the release steps.`)
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()

