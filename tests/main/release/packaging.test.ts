/**
 * The release domain: the Windows installer, the Mac set-up, the fuses, the
 * release workflow, the icons, the checksums and the release scripts.
 * Configuration is read as text, as electron-builder reads it; the pictures
 * are checked by their headers; the scripts by their exported helpers.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { resolveDataRoot } from '@main/app/paths'
import { answerStartupProbe, STARTUP_PROBE_SWITCH, startupProbeLine, startupProbeToken } from '@main/app/startup-probe'
import { StartupRunner } from '@main/startup/steps'
import { APP_ID, DATA_FOLDER_NAME, PRODUCT_NAME } from '@shared/product'
// @ts-expect-error — plain .mjs scripts, used here for their helpers
import { asarEntry, controlProblem, editedVerdict, holdsProbe, launch, locateInAsar, PROBE_SWITCH, probeLine, STARTED_UP, tamper } from '../../../scripts/release/asar-tamper-check.mjs'
// @ts-expect-error — a plain .mjs script
import { writeChecksums } from '../../../scripts/release/checksums.mjs'
// @ts-expect-error — a plain .mjs script
import { archsOf, describeBinary } from '../../../scripts/release/binary-arch.mjs'
// @ts-expect-error — a plain .mjs script
import { EXPECTED, FUSE_NAMES, SENTINEL, fuseProblems, readFuses } from '../../../scripts/release/fuses.mjs'
// @ts-expect-error — a plain .mjs script
import { ICNS_TYPES, ICO_SIZES, bmpFile, icnsFile, icoFile } from '../../../scripts/release/make-icons.mjs'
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

describe('the Mac set-up (configured, not built)', () => {
  const mac = section('mac')
  it('makes a disk image for Apple silicon and for Intel', () => {
    expect(mac).toMatch(/^\s+- target: dmg\n\s+arch:\n\s+- arm64\n\s+- x64$/m)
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

describe('the release workflow', () => {
  const wf = read('.github/workflows/build.yml')
  const job = (name: string): string => new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)+)`, 'm').exec(wf)?.[1] ?? ''

  it('checks every push and pull request: typecheck, lint and tests', () => {
    expect(wf).toMatch(/^on:\n {2}push:\n {4}branches: \['\*\*'\]\n {4}tags: \['v\*'\]\n {2}pull_request:\n {2}workflow_dispatch:/m)
    for (const step of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test']) expect(job('checks')).toContain(`- run: ${step}`)
    expect(wf).toMatch(/^permissions:\n {2}contents: read$/m)
  })

  it('builds the installer on a Windows machine for a tag or by hand, checks it, and keeps it as the run’s artifact', () => {
    const w = job('windows')
    expect(w).toContain('runs-on: windows-latest')
    expect(w).toMatch(/needs: \[checks\]/)
    expect(w).toContain("if: ${{ startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'workflow_dispatch' && inputs.installers) }}")
    for (const step of ['npm ci', 'npm run typecheck', 'npm run lint', 'npm test', 'npx electron-vite build']) expect(w).toContain(`- run: ${step}`)
    expect(w).toContain('run: npx electron-builder --win --publish never')
    expect(w).toContain('node scripts/release/binary-arch.mjs "release/win-unpacked/AETERNA CRM.exe" x64')
    expect(w).toContain('node scripts/release/binary-arch.mjs release/win-unpacked/resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node x64')
    expect(w).toContain('node scripts/release/fuses.mjs "release/win-unpacked/AETERNA CRM.exe"')
    expect(w).toContain('node scripts/release/asar-tamper-check.mjs release/win-unpacked')
    expect(w).toContain('node scripts/release/checksums.mjs release')
    expect(w).toContain('uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2')
    expect(w).toContain('release/SHA256SUMS.txt')
  })

  it('has the macOS job present and switched off', () => {
    const m = job('mac')
    expect(m).toContain('if: ${{ false }}')
    expect(m).toContain('runs-on: macos-15')
    expect(m).toContain('npx electron-builder --config build/mac-unsigned.yml --mac --arm64 --x64 --publish never')
    expect(m).toContain('npx electron-builder --mac --arm64 --x64 --publish never')
    expect(m).toContain('unset CSC_LINK CSC_KEY_PASSWORD')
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

describe('reading which processor a program is for', () => {
  const pe = (machine: number): Buffer => {
    const b = Buffer.alloc(256)
    b.write('MZ', 0, 'latin1')
    b.writeUInt32LE(0x80, 0x3c)
    b.writeUInt32LE(0x00004550, 0x80)
    b.writeUInt16LE(machine, 0x84)
    return b
  }
  it('reads a Windows program or module', () => {
    expect(archsOf(pe(0x8664))).toEqual(['x64'])
    expect(archsOf(pe(0xaa64))).toEqual(['arm64'])
    expect(describeBinary(pe(0x8664))).toEqual({ format: 'pe', archs: ['x64'] })
  })
  it('reads a Mac program, and one holding both', () => {
    const thin = Buffer.alloc(32)
    thin.writeUInt32LE(0xfeedfacf, 0)
    thin.writeUInt32LE(0x0100000c, 4)
    expect(archsOf(thin)).toEqual(['arm64'])
    const fat = Buffer.alloc(64)
    fat.writeUInt32BE(0xcafebabe, 0)
    fat.writeUInt32BE(2, 4)
    fat.writeUInt32BE(0x01000007, 8)
    fat.writeUInt32BE(0x0100000c, 28)
    expect(archsOf(fat)).toEqual(['x64', 'arm64'])
  })
  it('reads a Linux module, so a Linux-hosted build can prove it did not pack the Linux one', () => {
    const elf = Buffer.alloc(64)
    elf.writeUInt32BE(0x7f454c46, 0)
    elf[5] = 1
    elf.writeUInt16LE(0x3e, 18)
    expect(describeBinary(elf)).toEqual({ format: 'elf', archs: ['x64'] })
    expect(describeBinary(readFileSync(join(ROOT, 'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node')))?.format).toBe(process.platform === 'win32' ? 'pe' : process.platform === 'darwin' ? 'macho' : 'elf')
  })
  it('says when a file is neither', () => {
    expect(archsOf(Buffer.from('not a program at all'))).toBeNull()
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

describe('the tamper check', () => {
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
    integrityMessage: boolean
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
    const refused: Start = () => {
      const child = new StandIn()
      setImmediate(() => {
        child.stderr.write('[4242:FATAL:asar_util.cc(164)] Integrity check failed for asar archive (0a1b vs 2c3d)\n')
        child.end(null, 'SIGTRAP')
      })
      return child
    }
    const edited = await run(exe, { start: refused })
    expect(edited).toMatchObject({ answered: false, startedUp: false, ran: false, integrityMessage: true, signal: 'SIGTRAP' })
    expect(verdict('win32', edited)).toMatchObject({ result: 'pass', message: 'PASS: the edited app refused to start ("Integrity check failed for asar archive").' })
    expect(verdict('darwin', { ...edited, integrityMessage: false })).toMatchObject({ result: 'pass', message: 'PASS: the edited app refused to start (exit SIGTRAP); its code never ran.' })
  })

  it('an edited copy that answers fails on Windows and macOS, and is not applicable on Linux', async () => {
    const edited = await run(exe, { start: packagedCopy(folder()).start })
    expect(edited.ran).toBe(true)
    expect(verdict('win32', edited).result).toBe('fail')
    expect(verdict('darwin', edited).result).toBe('fail')
    expect(verdict('linux', edited)).toMatchObject({ result: 'not applicable', message: expect.stringContaining('NOT APPLICABLE') })
    // One that began start-up ran its code just the same.
    expect(verdict('win32', { answered: false, startedUp: true, ran: true }).result).toBe('fail')
    expect(verdict('linux', { ran: false }).result).toBe('unexpected')
  })

  it('stops a copy that says nothing, and a copy that could not be started proves nothing', async () => {
    const silent = new StandIn()
    const quiet = await run(exe, { seconds: 0.05, start: () => silent })
    expect(quiet).toMatchObject({ answered: false, ran: false, timedOut: true })
    expect(silent.signals).toEqual(['SIGKILL'])
    expect(verdict('win32', quiet)).toMatchObject({ result: 'pass', message: 'PASS: the edited app refused to start (it had to be stopped); its code never ran.' })

    const missing = await run(exe, {
      start: () => {
        throw new Error('spawn EACCES')
      }
    })
    expect(missing).toMatchObject({ answered: false, ran: false, error: expect.objectContaining({ message: 'spawn EACCES' }) })
    expect(verdict('win32', missing).result).toBe('fail')
    expect(verdict('linux', missing).result).toBe('fail')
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
    expect(await run(exe, { start })).toMatchObject({ answered: true, startedUp: false, code: 0, signal: null, error: null })
  })
})

describe('the Linux-hosted Windows build', () => {
  it('puts the uninstaller where electron-builder expects it, as its Wine stand-in', () => {
    expect(uninstallerPathFor('/r/AETERNA CRM Setup 1.0.0.exe')).toBe('/r/AETERNA CRM Setup 1.0.0.__uninstaller.exe')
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
