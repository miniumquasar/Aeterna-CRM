#!/usr/bin/env node
/* global process, console */
/**
 * Stands in for Wine when electron-builder makes a Windows installer on Linux.
 *
 * electron-builder produces the uninstaller by running the freshly built
 * installer in "build uninstaller" mode — under Wine on Linux and the Mac.
 * On macOS Catalina it extracts the uninstaller from that installer instead,
 * without running anything (its UninstallerReader). This script does the same
 * here, so no Wine is needed. build-win-on-linux.mjs points electron-builder
 * at it through ELECTRON_BUILDER_WINE_TOOLSET_DIR (a folder holding bin/wine,
 * wine-home/ and lib/, which is what electron-builder checks for).
 *
 * Called as: wine <installer.exe>   (the only call electron-builder makes)
 */
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const require = createRequire(join(root, 'package.json'))

/** Where electron-builder expects the uninstaller: beside the installer, named after it (NsisTarget.buildInstaller). */
export function uninstallerPathFor(installerPath) {
  return join(dirname(installerPath), `${basename(installerPath, 'exe')}__uninstaller.exe`)
}

async function main() {
  const [installer, ...rest] = process.argv.slice(2)
  if (!installer || !/\.exe$/i.test(installer)) {
    console.error(`wine-standin: expected an installer .exe to extract the uninstaller from, got: ${[installer, ...rest].join(' ')}`)
    process.exit(2)
  }
  const { UninstallerReader } = require('app-builder-lib/out/targets/nsis/nsisUtil.js')
  const out = uninstallerPathFor(installer)
  await UninstallerReader.exec(installer, out)
  console.log(`wine-standin: extracted the uninstaller to ${out}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`wine-standin: ${err.stack ?? err.message}`)
    process.exit(1)
  })
}
