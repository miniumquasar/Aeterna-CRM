/**
 * Level 5: the Windows installer, the Mac set-up, the release workflow, the
 * icons, the app's menu and the checksums. Configuration is read as text, as
 * electron-builder reads it; the pictures are checked by their headers.
 */
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import { menuTemplate, SUPPORT_MAILTO } from '../../src/main/menu-template'
import { COMPANY, DOWNLOAD_PAGE, OWNER, PRODUCT_NAME, SUPPORT_EMAIL } from '../../src/shared/product'
// @ts-expect-error — a plain .mjs script, used here for its helper
import { writeChecksums } from '../../scripts/checksums.mjs'
// @ts-expect-error — a plain .mjs script, used here for its helper
import { archsOf } from '../../scripts/binary-arch.mjs'

const ROOT = resolve(__dirname, '../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')
const bytes = (f: string): Buffer => readFileSync(join(ROOT, f))
const yml = read('electron-builder.yml')

/** The lines of one top-level section of electron-builder.yml. */
const section = (name: string): string => new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)+)`, 'm').exec(yml)?.[1] ?? ''

describe('the Windows installer', () => {
  const nsis = section('nsis')
  it('asks who it is for (just me by default), where, and starts the app at the end', () => {
    expect(nsis).toMatch(/^\s+oneClick: false$/m)
    expect(nsis).toMatch(/^\s+perMachine: false$/m)
    expect(nsis).toMatch(/^\s+allowToChangeInstallationDirectory: true$/m)
    expect(nsis).toMatch(/^\s+createDesktopShortcut: always$/m)
    expect(nsis).toMatch(/^\s+createStartMenuShortcut: true$/m)
    expect(nsis).toMatch(/^\s+runAfterFinish: true$/m)
  })

  it('keeps the data on uninstall unless asked, through build/installer.nsh, and makes full installers only', () => {
    expect(nsis).toMatch(/^\s+deleteAppDataOnUninstall: false$/m)
    expect(nsis).toMatch(/^\s+include: build\/installer\.nsh$/m)
    expect(nsis).toMatch(/^\s+differentialPackage: false$/m)
    expect(yml).toMatch(/^publish: null$/m)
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
  })

  it('ships British and US English only', () => {
    expect(/^electronLanguages:\n\s+- en-GB\n\s+- en-US$/m.test(yml)).toBe(true)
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

describe('the Mac set-up', () => {
  const mac = section('mac')
  it('makes a disk image for Apple silicon and for Intel, named for each', () => {
    expect(mac).toMatch(/^\s+- target: dmg\n\s+arch:\n\s+- arm64\n\s+- x64$/m)
    expect(mac).toMatch(/^\s+artifactName: AETERNA-CRM-\$\{version\}-\$\{arch\}\.\$\{ext\}$/m)
  })

  it('uses the hardened runtime with the entitlements file, and the Mac icon, for signed builds', () => {
    expect(mac).toMatch(/^\s+hardenedRuntime: true$/m)
    expect(mac).toMatch(/^\s+entitlements: build\/entitlements\.mac\.plist$/m)
    expect(mac).toMatch(/^\s+entitlementsInherit: build\/entitlements\.mac\.plist$/m)
    expect(mac).toMatch(/^\s+icon: build\/icon\.icns$/m)
  })

  it('asks for JIT only', () => {
    const keys = [...read('build/entitlements.mac.plist').matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])
    expect(keys).toEqual(['com.apple.security.cs.allow-jit'])
  })

  it('without an Apple Developer ID, signs ad hoc (Apple silicon runs nothing unsigned) with no hardened runtime', () => {
    const overlay = read('build/mac-unsigned.yml')
    expect(overlay).toMatch(/^extends: electron-builder\.yml$/m)
    expect(overlay).toMatch(/^mac:\n\s+identity: '-'\n\s+hardenedRuntime: false\n?$/m)
    // Only the signing changes: nothing else is set here.
    expect(overlay.split('\n').filter((l) => /^\S/.test(l) && !l.startsWith('#'))).toEqual(['extends: electron-builder.yml', 'mac:'])
    expect(yml).toMatch(/resetAdHocDarwinSignature: true/)
  })
})

describe('the Windows installers', () => {
  it('are one per processor, x64 and ARM64, named for each, with no third one holding both', () => {
    expect(section('win')).toMatch(/^\s+- target: nsis\n\s+arch:\n\s+- x64\n\s+- arm64$/m)
    expect(section('nsis')).toMatch(/^\s+buildUniversalInstaller: false$/m)
    expect(section('win')).toMatch(/^\s+artifactName: AETERNA-CRM-\$\{version\}-\$\{arch\}-setup\.\$\{ext\}$/m)
    expect(section('nsis')).toMatch(/^\s+artifactName: AETERNA-CRM-\$\{version\}-\$\{arch\}-setup\.\$\{ext\}$/m)
  })
})

describe('the release workflow', () => {
  const wf = read('.github/workflows/build.yml')
  /** The lines of one job. */
  const job = (name: string): string => new RegExp(`^  ${name}:\\n((?:    .*\\n|\\n)+)`, 'm').exec(wf)?.[1] ?? ''

  it('checks every push and pull request: typecheck, lint, tests, and a secret scan of every commit', () => {
    expect(wf).toMatch(/^on:\n  push:\n    branches: \[main\]\n    tags: \['v\*'\]\n  pull_request:\n  workflow_dispatch:/m)
    for (const step of ['npm run typecheck', 'npm run lint', 'npm test']) expect(job('checks')).toContain(`- run: ${step}`)
    expect(job('secrets')).toContain('fetch-depth: 0')
    expect(job('secrets')).toContain('./gitleaks git --redact --no-banner --exit-code 1 .')
    expect(wf).toMatch(/^permissions:\n  contents: read$/m)
  })

  it('builds both Windows installers on Windows in one run, and checks each is for its processor', () => {
    const w = job('windows')
    expect(w).toMatch(/needs: \[draft\]/)
    expect(w).toContain('runs-on: windows-latest')
    expect(w).toContain('run: npx electron-builder --win --publish never')
    // The arch list in electron-builder.yml wins over these, so each run would build both again.
    expect(w).not.toMatch(/--win --(?:x64|arm64)/)
    expect(w).toContain('node scripts/asar-tamper-check.mjs release/win-unpacked')
    for (const [dir, arch] of [['win-unpacked', 'x64'], ['win-arm64-unpacked', 'arm64']]) {
      expect(w).toContain(`node scripts/binary-arch.mjs "release/${dir}/AETERNA CRM.exe" ${arch}`)
      expect(w).toContain(`node scripts/binary-arch.mjs release/${dir}/resources/app.asar.unpacked/node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node ${arch}`)
    }
  })

  it('installs, starts and uninstalls the ARM64 installer on a Windows ARM machine', () => {
    const a = job('windows-arm')
    expect(a).toContain('runs-on: windows-11-arm')
    expect(a).toContain("-ArgumentList '/S'")
    expect(a).toContain('node scripts/asar-tamper-check.mjs "$dir"')
    expect(a).toContain('Uninstall AETERNA CRM.exe')
  })

  it('builds both disk images on an Apple silicon Mac, unsigned ones signed ad hoc, and starts each on its own kind of Mac', () => {
    const m = job('mac')
    expect(m).toContain('runs-on: macos-15')
    expect(m).toContain('npx electron-builder --config build/mac-unsigned.yml --mac --x64 --arm64 --publish never')
    expect(m).toContain('npx electron-builder --mac --x64 --arm64 --publish never')
    expect(m).toContain('codesign --verify --deep --strict')
    expect(m).toContain('node scripts/asar-tamper-check.mjs "$app"')
    const i = job('mac-intel')
    expect(i).toContain('runs-on: macos-15-intel')
    expect(i).toContain('node scripts/asar-tamper-check.mjs "$app"')
  })

  it('puts the installers in a draft release, never the workflow’s own downloads: the version’s for a tag, latest-build by hand', () => {
    expect(wf).not.toMatch(/upload-artifact|download-artifact/)
    expect(wf).toContain("RELEASE_TAG: ${{ startsWith(github.ref, 'refs/tags/v') && github.ref_name || 'latest-build' }}")
    const d = job('draft')
    expect(d).toMatch(/needs: \[checks, secrets\]/)
    expect(d).toContain("if: ${{ startsWith(github.ref, 'refs/tags/v') || (github.event_name == 'workflow_dispatch' && inputs.installers) }}")
    expect(d).toContain('gh release create "$RELEASE_TAG" --draft --verify-tag')
    expect(d).toContain('gh release create latest-build --draft')
    expect(d).toContain('gh release delete-asset latest-build')
    expect(job('windows')).toContain('gh release upload "$RELEASE_TAG" release/*-x64-setup.exe release/*-arm64-setup.exe --clobber')
    expect(job('mac')).toContain('gh release upload "$RELEASE_TAG" release/*.dmg --clobber')
    expect(job('windows-arm')).toContain("gh release download \"$RELEASE_TAG\" --pattern '*-arm64-setup.exe'")
    expect(job('mac-intel')).toContain("gh release download \"$RELEASE_TAG\" --pattern '*-x64.dmg'")
    for (const j of ['draft', 'windows', 'windows-arm', 'mac', 'mac-intel', 'release']) expect([j, /permissions:\n\s+contents: write/.test(job(j))]).toEqual([j, true])
  })

  it('adds the checksums after every start check, and leaves the release a draft', () => {
    const r = job('release')
    expect(r).toMatch(/needs: \[windows, windows-arm, mac, mac-intel\]/)
    expect(r).toContain('node scripts/checksums.mjs dist')
    expect(r).toContain('gh release upload "$RELEASE_TAG" dist/SHA256SUMS.txt --clobber')
    expect(r).toContain("--jq '.isDraft' | grep -qx true")
    expect(wf).not.toMatch(/gh release (?:create|edit)[^\n]*--draft=false|gh release edit[^\n]*--latest/)
  })

  it('builds an unsigned Mac app without the empty signing settings, which electron-builder would take as a certificate', () => {
    expect(job('mac').match(/unset CSC_LINK CSC_KEY_PASSWORD/g)).toHaveLength(2)
  })

  it('signs only with the secrets', () => {
    for (const s of ['WIN_CSC_LINK', 'WIN_CSC_KEY_PASSWORD', 'MAC_CSC_LINK', 'MAC_CSC_KEY_PASSWORD', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']) {
      expect(wf).toContain(`\${{ secrets.${s} }}`)
    }
  })
})

describe('the Licence Desk’s packaging', () => {
  const desk = read('licence-desk.yml')
  const sectionOf = (name: string): string => new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)+)`, 'm').exec(desk)?.[1] ?? ''

  it('is its own app, with its own name, id, icons and output folder', () => {
    expect(desk).toMatch(/^appId: uk\.co\.bitopi\.aeternacrm\.licencedesk$/m)
    expect(desk).toMatch(/^productName: AETERNA Licence Desk$/m)
    expect(sectionOf('extraMetadata')).toMatch(/^\s+productName: AETERNA Licence Desk$/m)
    expect(sectionOf('extraMetadata')).toMatch(/^\s+main: out-desk\/main\/index\.js$/m)
    expect(sectionOf('directories')).toMatch(/^\s+output: release-desk$/m)
    for (const f of ['build/desk/icon.ico', 'build/desk/icon.icns', 'build/desk/icon.png', 'build/desk/installerSidebar.bmp', 'build/desk/installerHeader.bmp']) {
      expect(bytes(f).length).toBeGreaterThan(0)
    }
    expect(bytes('build/desk/icon.ico').equals(bytes('build/icon.ico'))).toBe(false)
  })

  it('carries only its own built files: no packages and no native modules', () => {
    expect(sectionOf('files')).toBe("  - out-desk/**/*\n  - '!node_modules/**/*'\n")
    expect(desk).toMatch(/^npmRebuild: false$/m)
    expect(desk).toMatch(/^publish: null$/m)
    expect(desk).not.toMatch(/asarUnpack/)
  })

  it('has the app’s anti-tamper switches, and one installer or disk image per processor', () => {
    for (const fuse of ['runAsNode: false', 'enableNodeOptionsEnvironmentVariable: false', 'enableNodeCliInspectArguments: false', 'enableEmbeddedAsarIntegrityValidation: true', 'onlyLoadAppFromAsar: true']) {
      expect(sectionOf('electronFuses')).toContain(fuse)
    }
    expect(sectionOf('win')).toMatch(/- x64\n\s+- arm64/)
    expect(sectionOf('nsis')).toMatch(/^\s+buildUniversalInstaller: false$/m)
    expect(sectionOf('mac')).toMatch(/- arm64\n\s+- x64/)
    expect(read('build/desk/mac-unsigned.yml')).toMatch(/^extends: licence-desk\.yml\nmac:\n\s+identity: '-'\n\s+hardenedRuntime: false\n?$/m)
  })

  it('is built by the workflow into its own draft release, never the app’s', () => {
    const wf = read('.github/workflows/build.yml')
    expect(wf).toContain('DESK_TAG: licence-desk')
    expect(wf).toContain('gh release upload "$DESK_TAG" release-desk/*-x64-setup.exe release-desk/*-arm64-setup.exe --clobber')
    expect(wf).toContain('gh release upload "$DESK_TAG" release-desk/*.dmg --clobber')
    expect(wf).not.toMatch(/gh release upload "\$RELEASE_TAG" release-desk/)
    expect(wf).toContain('gh release create "$DESK_TAG" --draft')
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
  it('says when a file is neither', () => {
    expect(archsOf(Buffer.from('not a program at all'))).toBeNull()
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
  })

  it('icon.icns holds every size up to 1024 px', () => {
    const icns = bytes('build/icon.icns')
    expect(icns.subarray(0, 4).toString()).toBe('icns')
    expect(icns.readUInt32BE(4)).toBe(icns.length)
    const kinds: string[] = []
    for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4)) kinds.push(icns.subarray(at, at + 4).toString())
    expect(kinds).toEqual(['icp4', 'icp5', 'icp6', 'ic07', 'ic08', 'ic09', 'ic10', 'ic11', 'ic12', 'ic13', 'ic14'])
  })

  it('the PNGs and the installer pictures are the sizes Windows and Linux expect', () => {
    expect(pngSize(bytes('build/icon.png'))).toEqual([1024, 1024])
    expect(pngSize(bytes('resources/icon.png'))).toEqual([512, 512])
    const bmp = (f: string): [number, number, number] => {
      const b = bytes(f)
      return [b.readInt32LE(18), b.readInt32LE(22), b.readUInt16LE(28)]
    }
    expect(bmp('build/installerSidebar.bmp')).toEqual([164, 314, 24])
    expect(bmp('build/uninstallerSidebar.bmp')).toEqual([164, 314, 24])
    expect(bmp('build/installerHeader.bmp')).toEqual([150, 57, 24])
  })
})

describe('package.json for packaging', () => {
  const pkg = JSON.parse(read('package.json')) as { name: string; productName: string; author: { name: string }; dependencies: Record<string, string> }
  it('names the product and its maker', () => {
    expect(pkg.name).toBe('aeterna-crm')
    expect(pkg.productName).toBe(PRODUCT_NAME)
    expect(pkg.author.name).toBe(COMPANY)
    expect((pkg.author as unknown as { email: string }).email).toBe(SUPPORT_EMAIL)
  })

  it('names the company in the installers and the licence', () => {
    expect(read('electron-builder.yml')).toMatch(/^copyright: Copyright © 2026 Bitopi Services Limited$/m)
    expect(read('licence-desk.yml')).toMatch(/^copyright: Copyright © 2026 Bitopi Services Limited$/m)
    expect(read('electron-builder.yml')).toContain('maintainer: Bitopi Services Limited <support@bitopi.co.uk>')
    expect(read('LICENSE')).toContain('Copyright (c) 2026 Bitopi Services Limited')
    expect(read('LICENSE')).toContain(OWNER)
    // The old addresses are gone everywhere they were shown.
    for (const f of ['README.md', 'SECURITY.md', 'LICENSE', 'docs/INSTALLING.md', 'package.json', 'electron-builder.yml']) expect([f, read(f).includes('info@bitopi.co.uk')]).toEqual([f, false])
  })

  it('ships only what the main process loads: every package it imports, and nothing the screens bundle', () => {
    const files: string[] = []
    const walk = (dir: string): void => {
      for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const p = `${dir}/${e.name}`
        if (e.isDirectory()) walk(p)
        else if (/\.ts$/.test(e.name)) files.push(p)
      }
    }
    walk('src/main')
    walk('src/preload')
    walk('src/shared')
    const imported = new Set<string>()
    for (const f of files) {
      for (const m of read(f).matchAll(/^import (?!type )[^'"]*?from '([^'.@][^']*|@[^/']+\/[^']+)'/gm)) {
        const name = m[1].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0]
        const local = ['@shared', '@main', '@preload', '@renderer'].some((alias) => name.startsWith(`${alias}/`))
        if (!local && !name.startsWith('node:') && !['electron', 'https', 'http', 'events', 'crypto', 'fs', 'path', 'os', 'child_process'].includes(name)) imported.add(name)
      }
    }
    for (const name of imported) expect([name, name in pkg.dependencies]).toEqual([name, true])
    for (const name of ['react', 'react-dom', 'lucide-react', 'framer-motion', 'recharts', 'zustand']) expect(pkg.dependencies[name]).toBeUndefined()
  })
})

/** Every menu item, depth first. */
function items(menu: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return menu.flatMap((m) => [m, ...(Array.isArray(m.submenu) ? items(m.submenu) : [])])
}

describe('the app’s menu', () => {
  const sent: string[] = []
  const opened: string[] = []
  const hooks = { send: (a: string) => sent.push(a), openExternal: (u: string) => opened.push(u) }

  it('has no reload or developer tools in a packaged build, on any platform', () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const roles = items(menuTemplate(platform, true, hooks)).map((i) => i.role)
      expect(roles).not.toContain('reload')
      expect(roles).not.toContain('forceReload')
      expect(roles).not.toContain('toggleDevTools')
    }
    expect(items(menuTemplate('win32', false, hooks)).map((i) => i.role)).toContain('toggleDevTools')
  })

  it('is File, Edit, View and Help on Windows, with the app’s own menu first on a Mac', () => {
    expect(menuTemplate('win32', true, hooks).map((m) => m.label?.replace('&', ''))).toEqual(['File', 'Edit', 'View', 'Help'])
    expect(menuTemplate('darwin', true, hooks)[0].label).toBe(PRODUCT_NAME)
  })

  it('leaves Ctrl K to the screens, and sends its actions to them', () => {
    const all = items(menuTemplate('win32', true, hooks))
    const goTo = all.find((i) => i.label === 'Go to…')
    expect(goTo).toMatchObject({ accelerator: 'CmdOrCtrl+K', registerAccelerator: false })
    for (const label of ['Go to…', 'Guides and help', 'Settings', 'Report a problem…', 'Contact support…', 'Download page']) {
      const item = all.find((i) => i.label === label)
      ;(item?.click as unknown as () => void)()
    }
    expect(sent).toEqual(['goto', 'about', 'settings', 'report-problem'])
    expect(opened).toEqual([SUPPORT_MAILTO, DOWNLOAD_PAGE])
    expect(SUPPORT_MAILTO.startsWith(`mailto:${SUPPORT_EMAIL}?subject=`)).toBe(true)
    expect(DOWNLOAD_PAGE.startsWith('https://')).toBe(true)
  })
})

describe('the checksums', () => {
  it('lists each installer with its SHA-256, in the format sha256sum checks, and nothing else', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-'))
    writeFileSync(join(dir, 'AETERNA-CRM-5.0.0-setup.exe'), 'installer bytes')
    writeFileSync(join(dir, 'AETERNA-CRM-5.0.0-arm64.dmg'), 'disk image bytes')
    writeFileSync(join(dir, 'builder-debug.yml'), 'not a release file')
    const lines = await writeChecksums(dir)
    const sha = (s: string): string => createHash('sha256').update(s).digest('hex')
    expect(lines).toEqual([`${sha('disk image bytes')}  AETERNA-CRM-5.0.0-arm64.dmg`, `${sha('installer bytes')}  AETERNA-CRM-5.0.0-setup.exe`])
    expect(readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8')).toBe(`${lines.join('\n')}\n`)
  })
})
