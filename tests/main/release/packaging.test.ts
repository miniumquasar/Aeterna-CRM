/**
 * The release domain: the Windows installer, the Mac set-up, the fuses, the
 * release workflow, the icons, the checksums and the release scripts.
 * Configuration is read as text, as electron-builder reads it; the pictures
 * are checked by their headers; the scripts by their exported helpers.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { resolveDataRoot } from '@main/app/paths'
import { answerStartupProbe, STARTUP_PROBE_ANSWERED, STARTUP_PROBE_REFUSED, STARTUP_PROBE_SWITCH, startupProbeLine, startupProbeToken } from '@main/app/startup-probe'
import { StartupRunner } from '@main/startup/steps'
import { APP_ID, DATA_FOLDER_NAME, PRODUCT_NAME } from '@shared/product'
import {
  asarEntry,
  check,
  codeRan,
  controlProblem,
  editedVerdict,
  holdsProbe,
  INTEGRITY_MESSAGE,
  launch,
  locateInAsar,
  PROBE_EXIT_CODES,
  PROBE_SWITCH,
  probeLine,
  STARTED_UP,
  tamper
  // @ts-expect-error — plain .mjs scripts, used here for their helpers
} from '../../../scripts/release/asar-tamper-check.mjs'
// @ts-expect-error — a plain .mjs script
import { writeChecksums } from '../../../scripts/release/checksums.mjs'
// @ts-expect-error — a plain .mjs script
import { EXPECTED, FUSE_NAMES, SENTINEL, fuseProblems, readFuses } from '../../../scripts/release/fuses.mjs'
// @ts-expect-error — a plain .mjs script
import { BACKUP_ICON_FILE, BACKUP_ICON_SWITCH, ICNS_TYPES, ICO_SIZES, bmpFile, icnsFile, icoFile, runMode } from '../../../scripts/release/make-icons.mjs'
// @ts-expect-error — a plain .mjs script
import { uninstallerPathFor } from '../../../scripts/release/wine-standin.mjs'

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')
const bytes = (f: string): Buffer => readFileSync(join(ROOT, f))
const yml = read('electron-builder.yml')

/** The lines of one top-level section of electron-builder.yml. */
const section = (name: string): string => new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)+)`, 'm').exec(yml)?.[1] ?? ''

describe('packaging configuration', () => {
  it('has one source — electron-builder.yml — since a "build" section in package.json would silently replace it', () => {
    const pkg = JSON.parse(read('package.json')) as Record<string, unknown>
    expect(pkg.build).toBeUndefined()
    expect(pkg.productName).toBe(PRODUCT_NAME)
  })

  it('names the app as the code does', () => {
    expect(yml).toMatch(new RegExp(`^appId: ${APP_ID.replace(/\./g, '\\.')}$`, 'm'))
    expect(yml).toMatch(new RegExp(`^productName: ${PRODUCT_NAME}$`, 'm'))
    expect(yml).toMatch(/^asar: true$/m)
  })

  it('switches on every anti-tamper fuse and leaves cookie encryption off, as fuses.mjs expects', () => {
    const fuses = section('electronFuses')
    for (const [fuse, on] of Object.entries(EXPECTED as Record<string, boolean>)) {
      expect(fuses, fuse).toMatch(new RegExp(`^\\s+${fuse}: ${on}\\b`, 'm'))
    }
    expect(fuses).toMatch(/resetAdHocDarwinSignature: true/)
  })

  it('packs the built app and the production packages, without the database module’s sources', () => {
    const files = section('files')
    expect(files).toMatch(/^\s+- out\/\*\*\/\*$/m)
    expect(files).toContain("'!node_modules/better-sqlite3-multiple-ciphers/{deps,src,")
    expect(section('asarUnpack')).toContain("'**/node_modules/better-sqlite3-multiple-ciphers/**/*'")
    expect(yml).not.toMatch(/example\.com/)
  })

  it('bundles the en-GB spelling dictionary and ships British and US English only', () => {
    expect(section('extraResources')).toMatch(/from: build\/dictionaries\n\s+to: dictionaries/)
    expect(bytes('build/dictionaries/en-GB-10-1.bdic').length).toBeGreaterThan(100_000)
    expect(/^electronLanguages:\n\s+- en-GB\n\s+- en-US$/m.test(yml)).toBe(true)
  })

  it('ships only what the main process loads: every package it imports, and nothing the screens bundle', () => {
    const pkg = JSON.parse(read('package.json')) as { dependencies: Record<string, string> }
    for (const name of ['better-sqlite3-multiple-ciphers', 'exceljs', 'nodemailer']) expect(pkg.dependencies[name]).toBeDefined()
    for (const name of ['react', 'react-dom', 'lucide-react', 'framer-motion', 'recharts', 'zustand', '@tanstack/react-query']) expect([name, pkg.dependencies[name]]).toEqual([name, undefined])
  })
})

describe('the Windows installer', () => {
  const nsis = section('nsis')
  it('is NSIS for x64, per user by default, with desktop and Start-menu shortcuts, and starts the app at the end', () => {
    expect(section('win')).toMatch(/^\s+- target: nsis\n\s+arch:\n\s+- x64$/m)
    expect(nsis).toMatch(/^\s+oneClick: false$/m)
    expect(nsis).toMatch(/^\s+perMachine: false$/m)
    expect(nsis).toMatch(/^\s+allowToChangeInstallationDirectory: true$/m)
    expect(nsis).toMatch(/^\s+createDesktopShortcut: always$/m)
    expect(nsis).toMatch(/^\s+createStartMenuShortcut: true$/m)
    expect(nsis).toMatch(/^\s+runAfterFinish: true$/m)
    expect(nsis).toMatch(/^\s+buildUniversalInstaller: false$/m)
  })

  it('keeps the data on uninstall unless asked, through build/installer.nsh, and makes full installers only', () => {
    expect(nsis).toMatch(/^\s+deleteAppDataOnUninstall: false$/m)
    expect(nsis).toMatch(/^\s+include: build\/installer\.nsh$/m)
    expect(nsis).toMatch(/^\s+differentialPackage: false$/m)
    expect(yml).toMatch(/^publish: null$/m)
  })

  it('is named "AETERNA CRM Setup <version>.exe"', () => {
    expect(section('win')).toMatch(/^\s+artifactName: \$\{productName\} Setup \$\{version\}\.\$\{ext\}$/m)
    expect(nsis).toMatch(/^\s+artifactName: \$\{productName\} Setup \$\{version\}\.\$\{ext\}$/m)
  })

  it('uses the app’s icon and pictures, all present', () => {
    for (const f of ['build/icon.ico', 'build/installerSidebar.bmp', 'build/uninstallerSidebar.bmp', 'build/installerHeader.bmp']) {
      expect(yml).toContain(f)
      expect(bytes(f).length).toBeGreaterThan(0)
    }
    expect(section('win')).toMatch(/^\s+icon: build\/icon\.ico$/m)
  })

  it('leaves signing to the environment: nothing in the configuration turns it off or forces it', () => {
    expect(yml).not.toMatch(/identity: null/)
    expect(yml).not.toMatch(/forceCodeSigning: true/)
    expect(yml).not.toMatch(/signAndEditExecutable: false/)
    expect(yml).not.toMatch(/signExecutable: false/)
  })
})

describe('build/installer.nsh', () => {
  const nsh = read('build/installer.nsh')
  it('is uninstaller-only, so the installer has no unused functions (warnings are errors)', () => {
    expect(nsh.indexOf('!ifdef BUILD_UNINSTALLER')).toBeLessThan(nsh.indexOf('Var AeternaRemoveData'))
    expect(nsh.trimEnd().endsWith('!endif')).toBe(true)
  })

  it('offers "Also remove my data", unticked, and asks again with No as the default', () => {
    expect(nsh).toMatch(/!macro customUnWelcomePage[\s\S]*MUI_UNPAGE_WELCOME[\s\S]*UninstPage custom un\.aeternaDataPage un\.aeternaDataPageLeave/)
    expect(nsh).toContain('Also remove my data from this computer')
    expect(nsh).not.toMatch(/NSD_Check\b/)
    expect(nsh).toMatch(/MessageBox MB_YESNO\|MB_ICONEXCLAMATION\|MB_DEFBUTTON2/)
  })

  it('never removes data during an upgrade, and removes only the app’s own folder', () => {
    expect(nsh).toMatch(/Function un\.aeternaDataPage[\s\S]*\$\{if\} \$\{isUpdated\}\s+Abort/)
    const removal = /!macro customUnInstall([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? ''
    expect(removal).toMatch(/\$\{ifNot\} \$\{isUpdated\}\s+\$\{andIf\} \$AeternaRemoveData == \$\{BST_CHECKED\}/)
    expect(removal.match(/RMDir \/r "([^"]+)"/g)).toEqual(['RMDir /r "$APPDATA\\${PRODUCT_NAME}"'])
    expect(removal).not.toMatch(/DeleteReg/)
  })
})

describe('the Mac set-up (one Apple-silicon disk image)', () => {
  const mac = section('mac')
  it('makes one disk image, for Apple silicon', () => {
    expect(mac).toMatch(/^\s+- target: dmg\n\s+arch:\n\s+- arm64\n(?!\s+- )/m)
  })

  it('uses the hardened runtime with the entitlements file, the Mac icon, and notarisation from the environment', () => {
    expect(mac).toMatch(/^\s+hardenedRuntime: true$/m)
    expect(mac).toMatch(/^\s+entitlements: build\/entitlements\.mac\.plist$/m)
    expect(mac).toMatch(/^\s+entitlementsInherit: build\/entitlements\.mac\.plist$/m)
    expect(mac).toMatch(/^\s+icon: build\/icon\.icns$/m)
    expect(mac).toMatch(/^\s+notarize: true$/m)
    expect(yml).not.toMatch(/appleId|appleIdPassword|teamId/)
  })

  it('asks for JIT only', () => {
    const keys = [...read('build/entitlements.mac.plist').matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])
    expect(keys).toEqual(['com.apple.security.cs.allow-jit'])
  })

  it('without an Apple Developer ID, signs ad hoc (Apple silicon runs nothing unsigned) with no hardened runtime', () => {
    const overlay = read('build/mac-unsigned.yml')
    expect(overlay).toMatch(/^extends: electron-builder\.yml$/m)
    expect(overlay).toMatch(/^mac:\n\s+identity: '-'\n\s+hardenedRuntime: false\n?$/m)
    expect(overlay.split('\n').filter((l) => /^\S/.test(l) && !l.startsWith('#'))).toEqual(['extends: electron-builder.yml', 'mac:'])
  })
})

describe('the Mac app’s Info.plist: folder reasons, British English, the link name and the backup file type (P9.72b)', () => {
  const mac = section('mac')
  /** The lines of one key's block inside the mac section (two-space indent), up to the next key at that indent. */
  const macKey = (name: string): string => new RegExp(`^  ${name}:\\n((?:    .*\\n|      .*\\n)+)`, 'm').exec(mac)?.[1] ?? ''

  it('gives each folder question macOS asks one plain sentence, and makes British English the app’s own language (M-030, M-153)', () => {
    const info = macKey('extendInfo')
    expect(info).toMatch(/^ {4}CFBundleDevelopmentRegion: en_GB$/m)
    for (const key of [
      'NSDocumentsFolderUsageDescription',
      'NSDesktopFolderUsageDescription',
      'NSDownloadsFolderUsageDescription',
      'NSNetworkVolumesUsageDescription',
      'NSRemovableVolumesUsageDescription'
    ]) {
      const sentence = new RegExp(`^    ${key}: (.+)$`, 'm').exec(info)?.[1] ?? ''
      expect(sentence, key).toMatch(/^AETERNA CRM [^.]+\.$/)
      expect(sentence, key).not.toMatch(/: |#/)
    }
    expect(info.split('\n').filter((l) => l.trim() !== '')).toHaveLength(6)
  })

  it('names the aeterna-crm link scheme, separate from the page’s own aeterna://app/ (M-109)', () => {
    expect(macKey('protocols')).toBe('    - name: AETERNA CRM link\n      schemes:\n        - aeterna-crm\n')
    expect(yml.match(/- aeterna-crm$/gm)).toHaveLength(1)
  })

  it('registers .aeterna backups as the app’s own file type, opened as a viewer (M-112)', () => {
    expect(macKey('fileAssociations')).toMatch(/^ {4}- ext: aeterna\n {6}name: AETERNA CRM backup\n {6}role: Viewer\n/)
  })

  it('gives the backup file type its own document icon, committed in build/ before the configuration names it (P9.72ca, M-104)', () => {
    // electron-builder finds a named icon in build/ and refuses the build when it is missing.
    expect(macKey('fileAssociations')).toMatch(/^ {6}icon: backup\.icns$/m)
    expect(yml.match(/backup\.icns/g)).toHaveLength(1)
    expect(existsSync(join(ROOT, 'build/backup.icns'))).toBe(true)
    const icns = bytes('build/backup.icns')
    expect(icns.subarray(0, 4).toString()).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const kinds: Array<[string, number]> = []
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) kinds.push([icns.subarray(at, at + 4).toString(), pngSize(icns.subarray(at + 8))[0]])
    expect(kinds).toEqual(ICNS_TYPES)
    expect(icns.equals(bytes('build/icon.icns'))).toBe(false)
  })

  it('keeps all of it under mac alone: no other section, and build/mac-unsigned.yml names none of its own, since electron-builder joins arrays across extends', () => {
    for (const key of ['extendInfo', 'protocols', 'fileAssociations', 'CFBundleDevelopmentRegion', 'UsageDescription']) {
      expect(yml.replace(mac, '').includes(key), key).toBe(false)
      expect(read('build/mac-unsigned.yml').includes(key), key).toBe(false)
    }
  })

  it('leaves the win and nsis sections exactly as they were at the base, 3fe6939 (Windows unchanged)', () => {
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex')
    expect(sha(section('win'))).toBe('4e64da8180fdd8711a2aa257fb26f8d5f88cbd8e2fa855ebbdc933f17b29cfe3')
    expect(sha(section('nsis'))).toBe('3ea880c55c0b38aaa991a5936b9f22a4504bd53ed6976e66afe267e2ea77518f')
  })
})

describe('the release workflow', () => {
  const wf = read('.github/workflows/build.yml')
  const job = (name: string): string => new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)+)`, 'm').exec(wf)?.[1] ?? ''

  it('checks, when started by hand, a push to ci/build or a tag (P1.4a), on Linux and Windows, each leg to the end, with bash: typecheck, lint, tests held to the floors', () => {
    expect(wf).toContain("\non:\n  push:\n    branches: [ci/build]\n    tags: ['v*']\n  workflow_dispatch:\n    inputs:\n      installers:\n        description: Build the installer\n        type: boolean\n        default: true\n\npermissions:")
    expect(job('checks')).toMatch(/^ {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}os: \[ubuntu-latest, windows-latest\]\n {4}runs-on: \$\{\{ matrix\.os \}\}\n(?: {4}.*\n)*? {4}defaults:\n {6}run:\n {8}shell: bash\n/m)
    for (const step of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test -- --coverage']) expect(job('checks')).toContain(`- run: ${step}\n`)
    expect(job('checks')).toContain("\n    timeout-minutes: ${{ matrix.os == 'windows-latest' && 45 || 30 }}\n")
    expect(wf).toMatch(/^permissions:\n {2}contents: read$/m)
  })

  it('audits the shipped dependencies and the whole tree by the audit gate after npm ci, so Electron and the bundled screen libraries (devDependencies) are audited too', () => {
    const c = job('checks')
    const ci = c.indexOf('- run: npm ci')
    const shipped = c.search(/^\s+run: node scripts\/audit-gate\.mjs --omit=dev$/m)
    const whole = c.search(/^\s+run: node scripts\/audit-gate\.mjs$/m)
    expect(ci).toBeGreaterThanOrEqual(0)
    expect(shipped).toBeGreaterThan(ci)
    expect(whole).toBeGreaterThan(ci)
    expect(c).toMatch(/- name: Fail on a high or critical advisory in a shipped dependency\n\s+run: node scripts\/audit-gate\.mjs --omit=dev$/m)
    expect(c).toMatch(/- name: .*Electron, the screen libraries Vite bundles and the build tools.*\n\s+run: node scripts\/audit-gate\.mjs$/m)
    // OD-122 (b): an assessed advisory goes on docs/audit-exceptions.json, and no step is lowered to critical or runs npm audit itself.
    expect(wf).not.toMatch(/--audit-level[= ]critical/)
    expect(wf.split('\n').filter((l) => /^\s+run: .*npm audit/.test(l))).toEqual([])
    const header = wf.slice(0, Math.max(0, wf.indexOf('\nname: Build')))
    const comment = /((?:^ {6}#.*\n)+) {6}- name: Fail on a high or critical advisory in a shipped dependency\n/m.exec(job('checks'))?.[1] ?? ''
    for (const text of [header, comment]) {
      expect(text.replace(/\n\s*#\s*/g, ' ')).toMatch(/An assessed advisory goes on (that list|docs\/audit-exceptions\.json) \(docs\/04_TRD\.md section 2\.7\) instead of lowering a step to critical/)
      expect(text).toContain('docs/audit-exceptions.json')
    }
  })

  it('smoke tests the built app and then the end-to-end flows, after installing xvfb on Linux, and says so in the header (P4.23, P4.24)', () => {
    const c = job('checks')
    const build = c.indexOf('- run: npx electron-vite build\n')
    const xvfb = c.search(/^\s+if: \$\{\{ runner\.os == 'Linux' \}\}\n\s+run: command -v xvfb-run \|\| \(sudo apt-get update && sudo apt-get install -y xvfb\)$/m)
    const smoke = c.search(/^\s+run: npm run smoke -- --flows$/m)
    expect(build).toBeGreaterThanOrEqual(0)
    expect(xvfb).toBeGreaterThan(build)
    expect(smoke).toBeGreaterThan(xvfb)
    expect(wf.split('\n').filter((l) => /^\s+run: .*npm run smoke/.test(l))).toEqual(['        run: npm run smoke -- --flows', '        run: npm run smoke'])
    const header = wf.slice(0, Math.max(0, wf.indexOf('\nname: Build'))).replace(/\n#\s*/g, ' ')
    expect(header).toContain('the smoke test and the end-to-end flows (e2e/flows/), under xvfb on Linux')
    expect(c).toContain('name: smoke-test-results-${{ matrix.os }}\n')
  })

  it('builds the installer on a Windows machine for a tag, a push to ci/build or by hand, checks it, smoke tests the packaged app, and keeps it as the run’s artifact', () => {
    const w = job('windows')
    expect(w).toContain('runs-on: windows-latest')
    expect(w).toMatch(/needs: \[checks\]/)
    expect(w).toContain("if: ${{ startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'push' && github.ref == 'refs/heads/ci/build') || (github.event_name == 'workflow_dispatch' && inputs.installers) }}")
    for (const step of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'npx electron-vite build']) expect(w).toContain(`- run: ${step}`)
    expect(w).toContain('run: npx electron-builder --win --publish never')
    expect(w).toContain('node scripts/release/binary-arch.mjs "release/win-unpacked/AETERNA CRM.exe" x64')
    expect(w).toContain('node scripts/release/binary-arch.mjs release/win-unpacked/resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node x64')
    expect(w).toContain('node scripts/release/fuses.mjs "release/win-unpacked/AETERNA CRM.exe"')
    // P4.25: the packaged program, smoke tested after packaging with the sandbox on (e2e/launch.mjs starts what AETERNA_SMOKE_EXE names).
    const packagedSmoke = '\n      - name: Smoke test the packaged app, with the sandbox on\n        env:\n          AETERNA_SMOKE_EXE: release/win-unpacked/AETERNA CRM.exe\n        run: npm run smoke\n'
    expect(w.indexOf(packagedSmoke)).toBeGreaterThan(w.indexOf('--win --publish never'))
    expect(wf).not.toContain('--no-sandbox')
    expect(w).toContain('node scripts/release/asar-tamper-check.mjs release/win-unpacked')
    expect(w).toContain('node scripts/release/checksums.mjs release')
    expect(w).toContain('uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2')
    expect(w).toContain('release/SHA256SUMS.txt')
  })

  it('drives the program AETERNA_SMOKE_EXE names with its remote debugging port alone, and says which (P4.25, P4.25b)', () => {
    const launch = read('e2e/launch.mjs')
    const packaged = /^async function launchPackaged\(exe, dataDir\) \{\n[\s\S]*?^\}$/m.exec(launch)?.[0] ?? ''
    expect(launch).toContain('export const smokeExe = process.env.AETERNA_SMOKE_EXE?.trim() ? resolve(root, process.env.AETERNA_SMOKE_EXE.trim()) : null\n')
    expect(launch).toMatch(/^export async function launchApp\(dataDir\) \{\n {2}if \(smokeExe\) return launchPackaged\(smokeExe, dataDir\)\n/m)
    const said = "\n  console.log(`launch: the packaged program ${exe}, started with ${args.join(' ')} alone (the sandbox on)`)\n"
    const spawned = [packaged.match(/^ {2}const args = .*$/m)?.[0], packaged.match(/\bspawn\(.*\)/g), packaged.includes(said)]
    expect(spawned).toEqual(['  const args = [`--remote-debugging-port=${port}`]', ["spawn(exe, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })"], true])
  })

  it('has the macOS job present and switched off', () => {
    const m = job('mac')
    for (const line of ['if: ${{ false }}', 'runs-on: macos-15', 'unset CSC_LINK CSC_KEY_PASSWORD']) expect(m).toContain(line)
    expect(m).toContain('npx electron-builder --config build/mac-unsigned.yml --mac --arm64 --publish never')
    expect(m).toContain('npx electron-builder --mac --arm64 --publish never')
    expect(m).not.toContain('release/mac/')
    expect(m).not.toMatch(/binary-arch\.mjs .* x64/)
  })

  it('signs only with the secrets', () => {
    for (const s of ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
      expect(wf).toContain(`\${{ secrets.${s} }}`)
    }
  })
})

describe('the release scripts in package.json', () => {
  const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts
  it('build the installer on Windows, a test installer on Linux, the icons and the checksums', () => {
    expect(scripts['dist:win']).toContain('electron-builder --win --publish never')
    expect(scripts['dist:win:linux']).toBe('node scripts/release/build-win-on-linux.mjs')
    expect(scripts.icons).toBe('node scripts/release/make-icons.mjs')
    expect(scripts['release:checksums']).toBe('node scripts/release/checksums.mjs release')
  })
})

/** Width and height from a PNG's header. */
const pngSize = (b: Buffer): [number, number] => [b.readUInt32BE(16), b.readUInt32BE(20)]

describe('the icons', () => {
  it('icon.ico holds 16 to 256 px', () => {
    const ico = bytes('build/icon.ico')
    expect(ico.readUInt16LE(2)).toBe(1)
    const count = ico.readUInt16LE(4)
    const sizes = Array.from({ length: count }, (_, i) => ico[6 + i * 16] || 256)
    expect(sizes).toEqual([16, 20, 24, 32, 40, 48, 64, 128, 256])
    expect(sizes).toEqual(ICO_SIZES)
    // Each entry is a PNG.
    for (let i = 0; i < count; i += 1) {
      const offset = ico.readUInt32LE(6 + i * 16 + 12)
      expect(ico.subarray(offset, offset + 8).toString('hex')).toBe('89504e470d0a1a0a')
    }
  })

  it('icon.icns holds every size up to 1024 px', () => {
    const icns = bytes('build/icon.icns')
    expect(icns.subarray(0, 4).toString()).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const kinds: string[] = []
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) kinds.push(icns.subarray(at, at + 4).toString())
    expect(kinds).toEqual(['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10', 'ic11', 'ic12', 'ic13', 'ic14'])
    expect(kinds).toEqual((ICNS_TYPES as Array<[string, number]>).map(([k]) => k))
  })

  it('the PNG and the installer pictures are the sizes Windows expects', () => {
    expect(pngSize(bytes('build/icon.png'))).toEqual([1024, 1024])
    const bmp = (f: string): [number, number, number] => {
      const b = bytes(f)
      return [b.readInt32LE(18), b.readInt32LE(22), b.readUInt16LE(28)]
    }
    expect(bmp('build/installerSidebar.bmp')).toEqual([164, 314, 24])
    expect(bmp('build/uninstallerSidebar.bmp')).toEqual([164, 314, 24])
    expect(bmp('build/installerHeader.bmp')).toEqual([150, 57, 24])
  })

  it('come from the one artwork, build/icon.svg', () => {
    expect(read('build/icon.svg')).toContain('viewBox="0 0 1024 1024"')
  })

  it('icoFile, icnsFile and bmpFile write the formats the checks above read', () => {
    const png = Buffer.from('89504e470d0a1a0a' + '00'.repeat(24), 'hex')
    const ico = icoFile(new Map([[256, png], [16, png]]))
    expect(ico.readUInt16LE(4)).toBe(2)
    expect([ico[6], ico[22]]).toEqual([16, 0])
    const icns = icnsFile(new Map([16, 32, 64, 128, 256, 512, 1024].map((s) => [s, png])))
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const bmp = bmpFile(Buffer.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]), 2, 2)
    expect(bmp.subarray(0, 2).toString()).toBe('BM')
    expect([bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28)]).toEqual([2, 2, 24])
    // Bottom-up rows, 4-byte padded: the last source row comes first.
    expect([...bmp.subarray(54, 60)]).toEqual([7, 8, 9, 10, 11, 12])
  })
})

describe('the backup document icon and the disk image’s window (P9.72c)', () => {
  const sha = (f: string): string => createHash('sha256').update(bytes(f)).digest('hex')
  /** The Windows pictures as they were at the base, 3fe6939: the --backup-icon mode never touches them. */
  const WINDOWS_PICTURES: Record<string, string> = {
    'build/icon.ico': '577ae67d373aafecd3aee25b4f08c2cb7996cc507d18d12dd919a1843add9b6e',
    'build/installerSidebar.bmp': 'e19cadd3a4846684b78f95dc546c4c1b9673fd9f47302bbf678604e2cff1be40',
    'build/uninstallerSidebar.bmp': 'e19cadd3a4846684b78f95dc546c4c1b9673fd9f47302bbf678604e2cff1be40',
    'build/installerHeader.bmp': 'dc6e6c54838e8971da2aedfec859f4000ba94552df123f68833c4ebaf42e42a9'
  }

  it('keeps the Windows icon and installer pictures byte for byte as they were at the base (Windows unchanged)', () => {
    for (const [file, hash] of Object.entries(WINDOWS_PICTURES)) expect(sha(file), file).toBe(hash)
  })

  it('reads its mode from the arguments: everything into build/ as before, or --backup-icon into the folder given (build/ when none)', () => {
    const build = join(ROOT, 'build')
    expect(BACKUP_ICON_SWITCH).toBe('--backup-icon')
    expect(BACKUP_ICON_FILE).toBe('backup.icns')
    expect(runMode([], build)).toEqual({ mode: 'all', folder: build })
    expect(runMode(['--backup-icon'], build)).toEqual({ mode: 'backup-icon', folder: build })
    expect(runMode(['--backup-icon', '/tmp/somewhere'], build)).toEqual({ mode: 'backup-icon', folder: resolve('/tmp/somewhere') })
    expect(runMode(['--no-sandbox', 'make-icons.mjs', '--backup-icon', '--other'], build)).toEqual({ mode: 'backup-icon', folder: build })
  })

  it('--backup-icon draws backup.icns, every Apple size, into a scratch folder and writes nothing else', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'aeterna-backup-icon-'))
    const listBuild = (): string[] => readdirSync(join(ROOT, 'build')).sort()
    const before = listBuild()
    const hashes = Object.fromEntries(before.filter((f) => /\.(ico|icns|png|bmp)$/.test(f)).map((f) => [f, sha(`build/${f}`)]))
    // From Node (ELECTRON_RUN_AS_NODE under the test runner's Electron), as `node scripts/release/make-icons.mjs --backup-icon <folder>`.
    const code = await new Promise<number | null>((done) => {
      const child = spawn(process.execPath, [join(ROOT, 'scripts/release/make-icons.mjs'), '--backup-icon', folder], {
        cwd: ROOT,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: 'ignore'
      })
      child.on('exit', (exit) => done(exit))
      child.on('error', () => done(-1))
    })
    expect(code).toBe(0)
    expect(readdirSync(folder)).toEqual(['backup.icns'])
    const icns = readFileSync(join(folder, 'backup.icns'))
    expect(icns.subarray(0, 4).toString()).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const kinds: Array<[string, number]> = []
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) kinds.push([icns.subarray(at, at + 4).toString(), pngSize(icns.subarray(at + 8))[0]])
    expect(kinds).toEqual(ICNS_TYPES)
    // Not the app's own icon: a different picture.
    expect(icns.equals(bytes('build/icon.icns'))).toBe(false)
    // build/ is as it was: no new file, and every picture byte for byte the same.
    expect(listBuild()).toEqual(before)
    for (const [f, hash] of Object.entries(hashes)) expect(sha(`build/${f}`), f).toBe(hash)
    rmSync(folder, { recursive: true, force: true })
  }, 120_000)

  it('lays the disk image out tidily: a 540 × 380 window, 96 px icons, the app on the left and Applications on the right', () => {
    const dmg = section('dmg')
    expect(dmg).toMatch(/^ {2}window:\n {4}width: 540\n {4}height: 380$/m)
    expect(dmg).toMatch(/^ {2}iconSize: 96$/m)
    const contents = /^ {2}contents:\n((?: {4}.*\n?)+)/m.exec(dmg)?.[1] ?? ''
    const entries = contents.split(/^ {4}- /m).filter((e) => e.trim() !== '')
    expect(entries).toHaveLength(2)
    const [app, link] = entries
    expect(app).toMatch(/type: file/)
    expect(link).toMatch(/type: link/)
    expect(link).toMatch(/path: \/Applications/)
    const x = (entry: string): number => Number(/x: (\d+)/.exec(entry)?.[1])
    expect(x(app)).toBeLessThan(270)
    expect(x(link)).toBeGreaterThan(270)
  })
})

describe('reading the fuses from a binary', () => {
  const wire = (values: string): Buffer => Buffer.concat([Buffer.from('padding '), Buffer.from(SENTINEL, 'ascii'), Buffer.from([1, values.length]), Buffer.from(values, 'ascii'), Buffer.from(' more')])
  it('reads each fuse after the sentinel, in @electron/fuses’ order', () => {
    const read = readFuses(wire('00011000'))
    expect(read.version).toBe(1)
    expect(read.fuses).toEqual({
      runAsNode: false,
      enableCookieEncryption: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: true,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: false,
      loadBrowserProcessSpecificV8Snapshot: false,
      grantFileProtocolExtraPrivileges: false
    })
    expect(FUSE_NAMES).toHaveLength(8)
    expect(fuseProblems(read.fuses)).toEqual(['enableNodeCliInspectArguments: true, wanted false', 'onlyLoadAppFromAsar: false, wanted true'])
    expect(fuseProblems(readFuses(wire('00001100')).fuses)).toEqual([])
    expect(readFuses(Buffer.from('no sentinel here'))).toBeNull()
  })
  it('fails a binary that leaves the file protocol’s extra privileges on, or has no byte for that fuse', () => {
    expect(EXPECTED).toHaveProperty('grantFileProtocolExtraPrivileges', false)
    expect(fuseProblems(readFuses(wire('00001101')).fuses)).toEqual(['grantFileProtocolExtraPrivileges: true, wanted false'])
    expect(fuseProblems(readFuses(wire('0000110')).fuses)).toEqual(['grantFileProtocolExtraPrivileges: undefined, wanted false'])
  })
})

/** An archive in asar's layout: a size pickle, a header pickle holding the JSON index, then the files. */
function asar(files: Record<string, string | { unpacked: true; size: number }>): Buffer {
  let offset = 0
  const tree: { files: Record<string, unknown> } = { files: {} }
  const data: Buffer[] = []
  for (const [path, content] of Object.entries(files)) {
    let node = tree
    const parts = path.split('/')
    for (const part of parts.slice(0, -1)) node = ((node.files[part] ??= { files: {} }) as typeof tree)
    if (typeof content === 'string') {
      const bytes = Buffer.from(content)
      node.files[parts.at(-1) as string] = { size: bytes.length, offset: String(offset) }
      offset += bytes.length
      data.push(bytes)
    } else node.files[parts.at(-1) as string] = content
  }
  const json = Buffer.from(JSON.stringify(tree))
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4)])
  const headerPickle = Buffer.alloc(8 + padded.length)
  headerPickle.writeUInt32LE(4 + padded.length, 0)
  headerPickle.writeUInt32LE(json.length, 4)
  padded.copy(headerPickle, 8)
  const sizePickle = Buffer.alloc(8)
  sizePickle.writeUInt32LE(4, 0)
  sizePickle.writeUInt32LE(headerPickle.length, 4)
  return Buffer.concat([sizePickle, headerPickle, ...data])
}

describe('the tamper check', () => {
  it('changes one letter inside out/main/index.js, and nothing else', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'asar-')), 'app.asar')
    const original = asar({ 'package.json': '{"main":"out/main/index.js"}', 'out/main/index.js': 'log(`AETERNA CRM ${v} starting`)' })
    writeFileSync(p, original)
    const where = locateInAsar(original)
    expect(original.subarray(where.start, where.start + where.size).toString()).toBe('log(`AETERNA CRM ${v} starting`)')
    const at = tamper(p)
    const edited = readFileSync(p)
    expect(edited.subarray(where.start, where.start + where.size).toString()).toBe('log(`AETERNB CRM ${v} starting`)')
    expect([...edited].filter((b, i) => b !== original[i])).toHaveLength(1)
    expect(at).toBe(where.start + 11)
  })

  it('finds an unpacked entry in the index (the native module the Windows build must carry)', () => {
    const a = asar({ 'package.json': '{}', 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node': { unpacked: true, size: 2_280_960 } })
    expect(asarEntry(a, 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node')).toEqual({ unpacked: true, size: 2_280_960 })
    expect(asarEntry(a, 'node_modules/missing.node')).toBeNull()
    expect(() => locateInAsar(a, 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node')).toThrow(/unpacked/)
  })

  it('counts the app as started only when its own start-up steps are printed', () => {
    expect(codeRan('2026-11-22T12:50:12.991Z step 3/9 Database: started\n')).toBe(true)
    expect(codeRan('AETERNA_DATA_DIR is set but ignored\n2026-11-22T12:50:13.199Z step 4/9 Conversion of older sealed values: started')).toBe(true)
    expect(codeRan('[1234:ERROR:asar_util.cc] Integrity check failed for asar archive (abc vs def)\n')).toBe(false)
    expect(codeRan('step 3/9 Database: done in 208 ms')).toBe(false)
    expect(codeRan('')).toBe(false)
  })

  it('knows a build that holds the start-up probe from one that would start up in the PC’s own data folder', () => {
    const withProbe = asar({ 'package.json': '{}', 'out/main/index.js': `const STARTUP_PROBE_SWITCH = "${STARTUP_PROBE_SWITCH}";\nlog("AETERNA CRM")` })
    expect(holdsProbe(withProbe)).toBe(true)
    // The name anywhere else in the archive doesn't count: the main bundle is what answers.
    expect(holdsProbe(asar({ 'package.json': `{"probe":"${STARTUP_PROBE_SWITCH}"}`, 'out/main/index.js': 'log("AETERNA CRM")' }))).toBe(false)
  })

  it('still finds the probe in a copy it has edited, so an edited copy that runs can answer', () => {
    const p = join(mkdtempSync(join(tmpdir(), 'asar-')), 'app.asar')
    const bundle = `const name = "AETERNA CRM"; const probe = "${STARTUP_PROBE_SWITCH}"; const answer = "${startupProbeLine('')}" + token`
    writeFileSync(p, asar({ 'out/main/index.js': bundle }))
    tamper(p)
    const edited = readFileSync(p)
    expect(edited.includes('const name = "AETERNB CRM"')).toBe(true)
    expect(holdsProbe(edited)).toBe(true)
    expect(edited.includes(startupProbeLine(''))).toBe(true)
  })
})

describe('the tamper check’s launches', () => {
  type Env = Record<string, string | undefined>
  type Start = (exe: string, args: string[], options: { env: Env }) => unknown
  interface Launched {
    answered: boolean
    startedUp: boolean
    ran: boolean
    timedOut: boolean
    code: number | null
    signal: string | null
    error: Error | null
    integrityMessage: string | null
    log: string
  }
  /** A stand-in answers at once, so two seconds is long: a launch that goes wrong ends soon and the test says how. */
  const run = (program: string, options: { seconds?: number; start: Start }): Promise<Launched> => (launch as (exe: string, options: { seconds: number; start: Start }) => Promise<Launched>)(program, { seconds: 2, ...options })
  const verdict = editedVerdict as (platform: string, edited: Partial<Launched>) => { result: string; message: string; showLog?: boolean }
  const problem = controlProblem as (control: Partial<Launched>) => string | null
  const exe = '/opt/AETERNA CRM/aeterna-crm'
  const folder = (): string => mkdtempSync(join(tmpdir(), 'tamper-test-'))

  /** A started program as the script sees one: two output pipes, an exit, and a way to stop it. */
  class StandIn extends EventEmitter {
    readonly stdout = new PassThrough()
    readonly stderr = new PassThrough()
    readonly signals: string[] = []
    stopped = false

    kill(signal = 'SIGTERM'): boolean {
      this.signals.push(signal)
      this.end(null, signal)
      return true
    }

    /** The program ends: 'exit' at once, 'close' when both pipes have been read to their end. */
    end(code: number | null, signal: string | null = null): void {
      if (this.stopped) return
      this.stopped = true
      let open = 2
      const closed = (): void => {
        open -= 1
        if (open === 0) this.emit('close', code, signal)
      }
      this.stdout.once('end', closed)
      this.stderr.once('end', closed)
      this.stdout.end()
      this.stderr.end()
      setImmediate(() => this.emit('exit', code, signal))
    }
  }

  interface Copy {
    start: Start
    /** Every data folder a copy opened. */
    opened: string[]
    started: Array<{ child: StandIn; args: string[]; env: Env }>
  }

  /**
   * A packaged copy, as the app's own rules make it behave. Its code answers a start-up probe and
   * stops (answerStartupProbe). Otherwise it starts up: step 1, logged as the app logs it, then,
   * once Electron is ready, step 2 opens the data folder resolveDataRoot gives a packaged copy for
   * the environment it was started with. `answersProbe: false` is a build from before the probe.
   */
  function packagedCopy(appData: string, { answersProbe = true } = {}): Copy {
    const copy: Copy = {
      opened: [],
      started: [],
      start: (program, args, options) => {
        const child = new StandIn()
        copy.started.push({ child, args, env: options.env })
        setImmediate(() => {
          if (answersProbe && answerStartupProbe({ argv: [program, ...args], write: (text) => child.stdout.write(text), exit: (code) => child.end(code) })) return
          const runner = new StartupRunner(9, (line) => child.stdout.write(`${line}\n`))
          void runner.run(1, 'Single-instance lock and app ID', () => true).then(() => {
            // app.whenReady(), then step 2.
            setTimeout(() => {
              if (child.stopped) return
              const root = resolveDataRoot(appData, options.env, () => null, { packaged: true })
              mkdirSync(join(root, 'logs'), { recursive: true })
              writeFileSync(join(root, 'logs', 'startup.log'), 'step 2/9 Data folder: started\n')
              copy.opened.push(root)
            }, 40)
          })
        })
        return child
      }
    }
    return copy
  }

  it('uses the app’s own switch, answer and start-up line', async () => {
    expect(PROBE_SWITCH).toBe(STARTUP_PROBE_SWITCH)
    expect(probeLine('0123456789abcdef')).toBe(startupProbeLine('0123456789abcdef'))
    const lines: string[] = []
    await new StartupRunner(9, (line) => lines.push(line)).run(1, 'Single-instance lock and app ID', () => true)
    expect((STARTED_UP as RegExp).test(lines[0])).toBe(true)
    expect((STARTED_UP as RegExp).test(startupProbeLine('0123456789abcdef'))).toBe(false)
    expect(PROBE_EXIT_CODES).toEqual([STARTUP_PROBE_ANSWERED, STARTUP_PROBE_REFUSED])
  })

  it('knows both of Electron’s refusals: a file that doesn’t match the index, and an index that doesn’t match the app', () => {
    const message = INTEGRITY_MESSAGE as RegExp
    // lib/node/asar-fs-wrapper.ts and shell/common/asar/archive.cc in Electron 42.
    expect(message.exec('ASAR Integrity Violation: got a hash mismatch (0a1b vs 2c3d)')?.[0]).toBe('ASAR Integrity Violation')
    expect(message.exec('[4242:FATAL:archive.cc(164)] Integrity check failed for asar archive (0a1b vs 2c3d)')?.[0]).toBe('Integrity check failed for asar archive')
    expect(message.test(startupProbeLine('0123456789abcdef'))).toBe(false)
  })

  it('a packaged copy started the way the check used to start it opens its own data folder, whatever AETERNA_DATA_DIR says', async () => {
    // What went wrong after P1.19: the check set AETERNA_DATA_DIR and waited for logs/startup.log there.
    const appData = folder()
    const elsewhere = folder()
    const copy = packagedCopy(appData)
    const child = copy.start(exe, ['--enable-logging=stderr'], { env: { AETERNA_DATA_DIR: elsewhere } }) as StandIn
    await vi.waitFor(() => expect(copy.opened).toEqual([join(appData, DATA_FOLDER_NAME)]))
    expect(existsSync(join(appData, DATA_FOLDER_NAME, 'logs', 'startup.log'))).toBe(true)
    expect(readdirSync(elsewhere)).toEqual([])
    child.kill()
  })

  it('the control: tells that a packaged copy’s code ran from its answer, and no data folder is opened or made', async () => {
    const appData = folder()
    const copy = packagedCopy(appData)
    const control = await run(exe, { start: copy.start })
    expect(control).toMatchObject({ answered: true, startedUp: false, ran: true, timedOut: false, code: 0, signal: null, error: null })
    expect(problem(control)).toBeNull()
    expect(copy.opened).toEqual([])
    expect(readdirSync(appData)).toEqual([])
    expect(copy.started[0].child.signals).toEqual([])
  })

  it('is no control unless the app answered and did nothing else', () => {
    expect(problem({ answered: true, startedUp: false, error: null })).toBeNull()
    expect(problem({ answered: false, startedUp: false, error: null })).toMatch(/did not answer the start-up probe/)
    // An answer is not enough: an app that also begins start-up is on its way to a data folder.
    expect(problem({ answered: true, startedUp: true, error: null })).toMatch(/began start-up when it was probed/)
    expect(problem({ answered: false, startedUp: true, error: null })).toMatch(/began start-up when it was probed/)
    expect(problem({ answered: false, startedUp: false, error: new Error('spawn ENOENT') })).toMatch(/could not be started \(spawn ENOENT\)/)
  })

  it('starts the app with a token of its own and a temporary profile it removes, and sets no data folder', async () => {
    const copy = packagedCopy(folder())
    await run(exe, { start: copy.start })
    await run(exe, { start: copy.start })
    const [first, second] = copy.started
    const token = startupProbeToken([exe, ...first.args])
    expect(token).toMatch(/^[0-9a-f]{32}$/)
    expect(startupProbeToken([exe, ...second.args])).not.toBe(token)
    const profile = first.args.find((arg) => arg.startsWith('--user-data-dir='))?.slice('--user-data-dir='.length) ?? ''
    expect(profile.startsWith(join(tmpdir(), 'aeterna-tamper-profile-'))).toBe(true)
    expect(existsSync(profile)).toBe(false)
    expect(first.args).toContain('--enable-logging=stderr')
    // The script adds no AETERNA_DATA_DIR of its own (a packaged copy ignores one), and the app is never run as plain Node.
    expect(first.env.AETERNA_DATA_DIR).toBe(process.env.AETERNA_DATA_DIR)
    expect(first.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
  })

  it('stops a copy that begins start-up instead of answering, before it reaches a data folder', async () => {
    const appData = folder()
    const copy = packagedCopy(appData, { answersProbe: false })
    const control = await run(exe, { start: copy.start })
    expect(control).toMatchObject({ answered: false, startedUp: true, ran: true, timedOut: false })
    expect(problem(control)).toMatch(/began start-up when it was probed/)
    expect(copy.started[0].child.signals).toEqual(['SIGKILL'])
    await new Promise((done) => setTimeout(done, 80))
    expect(copy.opened).toEqual([])
    expect(readdirSync(appData)).toEqual([])
  })

  it('takes only its own token’s line, on a line of its own, as the answer', async () => {
    const say = (line: (token: string) => string): Start => (program, args) => {
      const child = new StandIn()
      setImmediate(() => {
        child.stdout.write(`${line(startupProbeToken([program, ...args]) ?? '')}\n`)
        child.end(0)
      })
      return child
    }
    expect((await run(exe, { start: say(() => startupProbeLine('0'.repeat(32))) })).answered).toBe(false)
    expect((await run(exe, { start: say((token) => `[1:ERROR] ${startupProbeLine(token)} was asked`) })).answered).toBe(false)
    expect((await run(exe, { start: say((token) => `${startupProbeLine(token)}\r`) })).answered).toBe(true)
  })

  it('an edited copy that Electron refuses gives no answer, and passes on Windows and macOS', async () => {
    const refused = (text: string, code: number | null, signal: string | null): Start => () => {
      const child = new StandIn()
      setImmediate(() => {
        child.stderr.write(text)
        child.end(code, signal)
      })
      return child
    }
    // A file that doesn't match the index: Electron's own script says so and exits with code 1.
    const file = await run(exe, { start: refused('ASAR Integrity Violation: got a hash mismatch (0a1b vs 2c3d)\n', 1, null) })
    expect(file).toMatchObject({ answered: false, startedUp: false, ran: false, timedOut: false, integrityMessage: 'ASAR Integrity Violation', code: 1 })
    expect(verdict('win32', file)).toEqual({ result: 'pass', message: 'PASS: the edited app refused to start ("ASAR Integrity Violation").' })
    expect(verdict('darwin', file).result).toBe('pass')
    // An index that doesn't match the app: Electron stops with a fatal error.
    const index = await run(exe, { start: refused('[4242:FATAL:archive.cc(164)] Integrity check failed for asar archive (0a1b vs 2c3d)\n', null, 'SIGTRAP') })
    expect(verdict('darwin', index)).toEqual({ result: 'pass', message: 'PASS: the edited app refused to start ("Integrity check failed for asar archive").' })
    // Ended by itself without running its code, but without Electron's message: still a pass, and it says what was missing.
    const wordless = await run(exe, { start: refused('', 1, null) })
    expect(verdict('win32', wordless)).toMatchObject({ result: 'pass', showLog: true, message: expect.stringMatching(/^PASS: the edited app did not run its code \(exit 1\).*integrity message was not in its output/) })
  })

  it('an edited copy that answers fails on Windows and macOS, and is not applicable on Linux', async () => {
    const edited = await run(exe, { start: packagedCopy(folder()).start })
    expect(edited).toMatchObject({ answered: true, ran: true })
    expect(verdict('win32', edited)).toMatchObject({ result: 'fail', message: expect.stringContaining('FAIL: the edited app ran its code') })
    expect(verdict('darwin', edited).result).toBe('fail')
    expect(verdict('linux', edited)).toMatchObject({ result: 'not applicable', message: expect.stringContaining('NOT APPLICABLE') })
    expect(verdict('linux', { answered: false, startedUp: false, ran: false }).result).toBe('unexpected')
  })

  it('an edited copy that begins start-up fails on every platform', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      expect([platform, verdict(platform, { answered: false, startedUp: true, ran: true })]).toEqual([platform, expect.objectContaining({ result: 'fail', message: expect.stringContaining('began start-up when it was probed') })])
      expect([platform, verdict(platform, { answered: true, startedUp: true, ran: true }).result]).toEqual([platform, 'fail'])
    }
  })

  it('a launch that proves nothing is not a pass: stopped for saying nothing, ended as a probed app does, or never started', async () => {
    const silent = new StandIn()
    const quiet = await run(exe, { seconds: 0.05, start: () => silent })
    expect(quiet).toMatchObject({ answered: false, ran: false, timedOut: true })
    expect(silent.signals).toEqual(['SIGKILL'])
    expect(verdict('win32', quiet)).toMatchObject({ result: 'fail', message: expect.stringContaining('neither answered nor ended by itself') })
    expect(verdict('darwin', { ...quiet, integrityMessage: 'ASAR Integrity Violation' }).result).toBe('fail')

    // The probe's own exit codes with no answer read: its code may have run.
    for (const code of [STARTUP_PROBE_ANSWERED, STARTUP_PROBE_REFUSED]) {
      expect([code, verdict('win32', { answered: false, startedUp: false, ran: false, timedOut: false, code, signal: null, error: null, integrityMessage: null })]).toEqual([code, expect.objectContaining({ result: 'fail', message: expect.stringContaining(`(exit ${code})`) })])
    }

    const missing = await run(exe, {
      start: () => {
        throw new Error('spawn EACCES')
      }
    })
    expect(missing).toMatchObject({ answered: false, ran: false, error: expect.objectContaining({ message: 'spawn EACCES' }) })
    for (const platform of ['win32', 'darwin', 'linux']) expect([platform, verdict(platform, missing).result]).toEqual([platform, 'fail'])
  })

  it('reads a real program’s answer through its output pipe', async () => {
    const prefix = `${STARTUP_PROBE_SWITCH}=`
    const program = join(folder(), 'answer.cjs')
    writeFileSync(
      program,
      [
        `const arg = process.argv.find((a) => a.startsWith(${JSON.stringify(prefix)}))`,
        `require('node:fs').writeSync(1, ${JSON.stringify(startupProbeLine(''))} + arg.slice(${prefix.length}) + '\\n')`,
        'process.exit(0)'
      ].join('\n')
    )
    // The tests run under Electron's own Node, so the stand-in program does too.
    const start: Start = (_exe, args, options) => spawn(process.execPath, [program, ...args], { ...options, env: { ...options.env, ELECTRON_RUN_AS_NODE: '1' } })
    expect(await run(exe, { seconds: 15, start })).toMatchObject({ answered: true, startedUp: false, code: 0, signal: null, error: null })
  })

  describe('the whole check on a build folder', () => {
    const MAIN = `const PRODUCT = { name: "AETERNA CRM" }; const STARTUP_PROBE_SWITCH = "${STARTUP_PROBE_SWITCH}";`
    const run = check as (dir: string, options: { start: Start; platform: string; seconds: number; say: (line: string) => void }) => Promise<number>

    /** Where an unpacked build keeps its program and its archive on the system the tests run on (findApp in the script). */
    const layout =
      process.platform === 'darwin'
        ? { name: 'mac', program: join('AETERNA CRM.app', 'Contents', 'MacOS', 'AETERNA CRM'), archive: join('AETERNA CRM.app', 'Contents', 'Resources', 'app.asar'), fromProgram: join('..', 'Resources', 'app.asar') }
        : { name: process.platform === 'win32' ? 'win-unpacked' : 'linux-unpacked', program: process.platform === 'win32' ? 'AETERNA CRM.exe' : 'aeterna-crm', archive: join('resources', 'app.asar'), fromProgram: join('resources', 'app.asar') }

    function buildFolder(main = MAIN): string {
      const dir = join(folder(), layout.name)
      mkdirSync(dirname(join(dir, layout.program)), { recursive: true })
      mkdirSync(dirname(join(dir, layout.archive)), { recursive: true })
      writeFileSync(join(dir, layout.program), '', { mode: 0o755 })
      writeFileSync(join(dir, layout.archive), asar({ 'package.json': '{"main":"out/main/index.js"}', 'out/main/index.js': main }))
      return dir
    }

    interface Machine extends Copy {
      /** For each launch: the program started, and whether its archive had been edited by then. */
      launches: Array<{ program: string; edited: boolean }>
    }

    /**
     * A PC running the copy. Where Electron checks the archive (Windows and macOS), a copy whose
     * main bundle has been edited is refused before any of the app's code runs, as Electron 42
     * refuses it; otherwise the copy behaves as a packaged copy does.
     */
    function machine(appData: string, { integrity, answersProbe = true }: { integrity: boolean; answersProbe?: boolean }): Machine {
      const copy = packagedCopy(appData, { answersProbe })
      const pc: Machine = {
        ...copy,
        launches: [],
        start: (program, args, options) => {
          const edited = !readFileSync(join(dirname(program), layout.fromProgram)).includes(MAIN)
          pc.launches.push({ program, edited })
          if (!(integrity && edited)) return copy.start(program, args, options)
          const child = new StandIn()
          setImmediate(() => {
            child.stderr.write('ASAR Integrity Violation: got a hash mismatch (0a1b vs 2c3d)\n')
            child.end(1)
          })
          return child
        }
      }
      return pc
    }

    it('controls and edits one temporary copy, passes when Electron refuses the edit, and opens no data folder', async () => {
      const appData = folder()
      const dir = buildFolder()
      const before = readFileSync(join(dir, layout.archive))
      const pc = machine(appData, { integrity: true })
      const said: string[] = []
      expect(await run(dir, { start: pc.start, platform: 'win32', seconds: 2, say: (line) => said.push(line) })).toBe(0)
      expect(said).toEqual([
        `App: ${join(dir, layout.program)}`,
        'Control: a copy of the untouched app runs its code. It answered the start-up probe and stopped before start-up began.',
        expect.stringMatching(/^Edited one byte of .*app\.asar at offset \d+\.$/),
        'PASS: the edited app refused to start ("ASAR Integrity Violation").'
      ])
      // Both launches are of the same copy in the temporary folder: untouched first, then edited.
      expect(pc.launches.map((l) => l.edited)).toEqual([false, true])
      expect(pc.launches[0].program).toBe(pc.launches[1].program)
      expect(pc.launches[0].program.startsWith(join(tmpdir(), 'aeterna-tamper-'))).toBe(true)
      expect(pc.launches[0].program.startsWith(dir)).toBe(false)
      // The build itself is untouched, the copy is gone, and nothing was opened or made where the app keeps its data.
      expect(readFileSync(join(dir, layout.archive)).equals(before)).toBe(true)
      expect(existsSync(pc.launches[0].program)).toBe(false)
      expect(pc.opened).toEqual([])
      expect(readdirSync(appData)).toEqual([])
    })

    it('fails when the edited copy runs where Electron should have refused it, and is not applicable on Linux', async () => {
      const said: string[] = []
      const say = (line: string): void => void said.push(line)
      const unprotected = machine(folder(), { integrity: false })
      expect(await run(buildFolder(), { start: unprotected.start, platform: 'win32', seconds: 2, say })).toBe(1)
      expect(said.at(-1)).toContain('FAIL: the edited app ran its code')
      expect(await run(buildFolder(), { start: machine(folder(), { integrity: false }).start, platform: 'darwin', seconds: 2, say })).toBe(1)
      const linux = machine(folder(), { integrity: false })
      expect(await run(buildFolder(), { start: linux.start, platform: 'linux', seconds: 2, say })).toBe(0)
      expect(said.at(-1)).toContain('NOT APPLICABLE')
      expect([...unprotected.opened, ...linux.opened]).toEqual([])
    })

    it('refuses a build with no probe before starting it', async () => {
      const pc = machine(folder(), { integrity: true })
      const dir = buildFolder('const PRODUCT = { name: "AETERNA CRM" };')
      await expect(run(dir, { start: pc.start, platform: 'win32', seconds: 2, say: () => undefined })).rejects.toThrow(/has no start-up probe.*It was not started/)
      expect(pc.launches).toEqual([])
    })

    it('has no control when the copy begins start-up, stops it, and never edits or launches again', async () => {
      const appData = folder()
      const pc = machine(appData, { integrity: true, answersProbe: false })
      await expect(run(buildFolder(), { start: pc.start, platform: 'win32', seconds: 2, say: () => undefined })).rejects.toThrow(/Control failed: the untouched app began start-up when it was probed/)
      expect(pc.launches.map((l) => l.edited)).toEqual([false])
      expect(pc.started[0].child.signals).toEqual(['SIGKILL'])
      await new Promise((done) => setTimeout(done, 80))
      expect(pc.opened).toEqual([])
      expect(readdirSync(appData)).toEqual([])
      expect(existsSync(pc.launches[0].program)).toBe(false)
    })
  })
})

describe('the Linux-hosted Windows build', () => {
  it('puts the uninstaller where electron-builder expects it, as its Wine stand-in', () => {
    expect(uninstallerPathFor(join('/r', 'AETERNA CRM Setup 1.0.0.exe'))).toBe(join('/r', 'AETERNA CRM Setup 1.0.0.__uninstaller.exe'))
  })

  it('never touches node_modules: it stages a copy, fetches the Windows module there, and restores nothing because nothing changed', () => {
    const script = read('scripts/release/build-win-on-linux.mjs')
    expect(script).toContain("'--runtime', 'electron', '--target', electronVersion, '--platform', 'win32', '--arch', 'x64'")
    expect(script).toContain('-c.npmRebuild=false')
    expect(script).toContain('-c.win.signExecutable=false')
    expect(script).toContain('ELECTRON_BUILDER_WINE_TOOLSET_DIR')
    expect(script).toContain("The module in node_modules is no longer the Linux build")
  })
})

describe('the checksums', () => {
  it('lists each installer with its SHA-256, in the format sha256sum checks, and nothing else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-'))
    writeFileSync(join(dir, 'AETERNA CRM Setup 1.0.0.exe'), 'installer bytes')
    writeFileSync(join(dir, 'AETERNA CRM 1.0.0 arm64.dmg'), 'disk image bytes')
    writeFileSync(join(dir, 'builder-debug.yml'), 'not a release file')
    const lines = await writeChecksums(dir)
    const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
    expect(lines).toEqual([`${sha('disk image bytes')}  AETERNA CRM 1.0.0 arm64.dmg`, `${sha('installer bytes')}  AETERNA CRM Setup 1.0.0.exe`])
    expect(readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8')).toBe(`${lines.join('\n')}\n`)
  })
})

describe('the release documents', () => {
  it('are all present, with the SmartScreen steps, the Companies House key steps, and the drafts marked for a solicitor', () => {
    expect(read('docs/INSTALLING.md')).toMatch(/More info[\s\S]*Run anyway/)
    expect(read('docs/RELEASING.md')).toContain('npm run dist:win:linux')
    expect(read('docs/USER-GUIDE.md')).toContain('setup wizard')
    expect(read('docs/ADMIN-GUIDE.md')).toContain('developer.company-information.service.gov.uk')
    for (const f of ['docs/legal/EULA.md', 'docs/legal/PRIVACY-NOTICE.md']) expect(read(f)).toMatch(/DRAFT[\s\S]*solicitor/)
    expect(read('docs/legal/EULA.md')).toContain('£175')
  })
})
