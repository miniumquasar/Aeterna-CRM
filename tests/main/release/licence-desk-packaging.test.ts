/**
 * The Licence Desk's packaging (licence-desk.yml, P4.41; docs/04_TRD.md
 * §12.9): the vendor's tool as one portable .exe for Windows and a disk image
 * for the Mac. It is packed apart from AETERNA CRM, with the app's own
 * anti-tamper switches. The configuration is read as text, as electron-builder
 * reads it.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { APP_ID, PRODUCT_NAME } from '@shared/product'

const ROOT = resolve(__dirname, '../../..')
const read = (f: string): string => readFileSync(join(ROOT, f), 'utf8')
const desk = read('licence-desk.yml')
const app = read('electron-builder.yml')
const pkg = JSON.parse(read('package.json')) as { scripts: Record<string, string>; build?: unknown }

/** The lines of one top-level section of a packaging file. */
const section = (yml: string, name: string): string => new RegExp(`^${name}:\\n((?:[ #].*\\n|\\n)+)`, 'm').exec(yml)?.[1] ?? ''

/** A section's own settings, comments left out: name to value, as written. */
function settings(yml: string, name: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const line of section(yml, name).split('\n')) {
    const m = /^ {2}([A-Za-z]+): ([^#]*?)\s*(?:#.*)?$/.exec(line)
    if (m) found[m[1]] = m[2]
  }
  return found
}

/** A section's list items, as written. */
const items = (yml: string, name: string): string[] => [...section(yml, name).matchAll(/^ {2}- (.+)$/gm)].map((m) => m[1])

describe('the Licence Desk’s packaging', () => {
  it('is a product of its own: its own id and name, never the app’s', () => {
    const id = /^appId: (.+)$/m.exec(desk)?.[1]
    expect(id).toBe(`${APP_ID}.licencedesk`)
    expect(/^productName: (.+)$/m.exec(desk)?.[1]).toBe('AETERNA Licence Desk')
    expect(desk).not.toMatch(new RegExp(`^productName: ${PRODUCT_NAME}$`, 'm'))
    // The window's own name is the same words (main.ts sets it before anything reads it).
    expect(read('tools/licence-desk/main.ts')).toContain("const NAME = 'AETERNA Licence Desk'")
  })

  it('gives the packed Desk its own name, version and entry file, the one its build writes', () => {
    const meta = settings(desk, 'extraMetadata')
    expect(meta.name).toBe('aeterna-licence-desk')
    expect(meta.productName).toBe('AETERNA Licence Desk')
    expect(meta.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(meta.main).toBe('dist/desk/main/index.js')
    const build = read('electron.vite.desk.config.ts')
    expect(build).toContain("const out = resolve('dist/desk')")
    expect(build).toContain("outDir: resolve(out, 'main')")
    expect(build).toContain("entryFileNames: '[name].js'")
  })

  it('packs the built Desk and nothing else: no package, no source map, nothing of the app’s', () => {
    expect(items(desk, 'files')).toEqual(['dist/desk/**/*', "'!**/*.map'", "'!node_modules/**'"])
    expect(desk).toMatch(/^npmRebuild: false$/m)
    expect(desk).toMatch(/^nodeGypRebuild: false$/m)
    expect(desk).toMatch(/^asar: true$/m)
    expect(desk).toMatch(/^publish: null$/m)
    expect(section(desk, 'files')).not.toMatch(/\bout\//)
    expect(desk).not.toMatch(/^(afterPack|extraResources|asarUnpack|extends):/m)
  })

  it('writes into its own folder, and the app’s packaging never reads the Desk', () => {
    expect(settings(desk, 'directories')).toEqual({ buildResources: 'build', output: 'release/desk' })
    expect(app).not.toMatch(/dist\/|licence-desk|Licence Desk/)
    expect(items(app, 'files')[0]).toBe('out/**/*')
    // Neither build's output is ever committed.
    const ignored = read('.gitignore').split('\n')
    expect(ignored).toContain('dist/')
    expect(ignored).toContain('/release/')
    // One packaging file each; a "build" section in package.json would replace the app's.
    expect(pkg.build).toBeUndefined()
  })

  it('switches every anti-tamper fuse exactly as the app does', () => {
    const fuses = settings(desk, 'electronFuses')
    expect(fuses).toEqual(settings(app, 'electronFuses'))
    expect(fuses).toMatchObject({
      runAsNode: 'false',
      enableNodeOptionsEnvironmentVariable: 'false',
      enableNodeCliInspectArguments: 'false',
      enableEmbeddedAsarIntegrityValidation: 'true',
      onlyLoadAppFromAsar: 'true',
      grantFileProtocolExtraPrivileges: 'false',
      resetAdHocDarwinSignature: 'true'
    })
  })

  it('serves its page from its own scheme, which the file-protocol switch requires of a packed Desk', () => {
    const main = read('tools/licence-desk/main.ts')
    expect(main).toContain('protocol.registerSchemesAsPrivileged([{ scheme: DESK_SCHEME')
    expect(main).toContain('win.loadURL(devUrl ?? DESK_PAGE_URL)')
    expect(main).not.toMatch(/\.loadFile\(/)
  })

  it('builds one portable program for Windows x64: no installer', () => {
    expect(section(desk, 'win')).toMatch(/^ {2}target:\n {4}- target: portable\n {6}arch:\n {8}- x64\n/m)
    expect(desk).not.toMatch(/target: nsis|^nsis:/m)
    expect(section(desk, 'win')).not.toMatch(/arm64|ia32/)
    expect(settings(desk, 'win').icon).toBe('build/icon.ico')
    expect(settings(desk, 'portable').artifactName).toBe('${productName} ${version}.${ext}')
  })

  it('builds one disk image for Apple silicon, signed ad hoc and never notarised', () => {
    const mac = section(desk, 'mac')
    expect(mac).toMatch(/^ {2}target:\n {4}- target: dmg\n {6}arch:\n {8}- arm64\n/m)
    expect(mac).not.toMatch(/- x64|universal/)
    expect(settings(desk, 'mac')).toMatchObject({ identity: "'-'", hardenedRuntime: 'false', notarize: 'false', icon: 'build/icon.icns', artifactName: '${productName} ${version} ${arch}.${ext}' })
  })

  it('ships British and US English only, as the app', () => {
    expect(items(desk, 'electronLanguages')).toEqual(['en-GB', 'en-US'])
    expect(items(desk, 'electronLanguages')).toEqual(items(app, 'electronLanguages'))
  })
})

describe('the Licence Desk’s scripts', () => {
  const builder = 'electron-builder --config licence-desk.yml'

  it('builds with its own configuration and starts from what it built', () => {
    expect(pkg.scripts['desk:build']).toBe('electron-vite build --config electron.vite.desk.config.ts')
    expect(pkg.scripts['desk:start']).toBe('npm run desk:build && electron dist/desk/main/index.js')
    // No dev server: the page's policy has no room for one's inline script.
    expect(pkg.scripts['desk:dev']).toBeUndefined()
  })

  it('packs for one system each, from a new build, checked first, with checksums after, and publishes nothing', () => {
    const win = pkg.scripts['desk:win']
    const mac = pkg.scripts['desk:mac']
    expect(win).toBe(`npm run typecheck && npm run lint && npm run desk:build && ${builder} --win --x64 --publish never && node scripts/release/checksums.mjs release/desk`)
    expect(mac).toBe(`npm run typecheck && npm run lint && npm run desk:build && ${builder} --mac --arm64 --publish never && node scripts/release/checksums.mjs release/desk`)
    expect(pkg.scripts['desk:unpack']).toBe(`npm run desk:build && ${builder} --dir --publish never`)
  })

  it('drives the Desk from its window: the built one, or the one packed for this system', () => {
    expect(pkg.scripts['desk:smoke']).toBe('npm run desk:build && node e2e/desk.mjs')
    expect(pkg.scripts['desk:smoke:packed']).toBe('npm run desk:unpack && node e2e/desk.mjs --packed')
    const run = read('e2e/desk.mjs')
    // The packed program it starts by default is the one desk:unpack leaves, under this file's output folder.
    expect(run).toContain("'release/desk/win-unpacked/AETERNA Licence Desk.exe'")
    expect(run).toContain("'release/desk/mac-arm64/AETERNA Licence Desk.app/Contents/MacOS/AETERNA Licence Desk'")
    expect(run).toContain("'release/desk/linux-unpacked/aeterna-licence-desk'")
    expect(run).toContain("'dist/desk/main/index.js'")
  })

  it('is named by no script of the app’s, and names none of the app’s packaging', () => {
    for (const [name, script] of Object.entries(pkg.scripts)) {
      if (name.startsWith('desk:')) {
        expect(script, name).not.toMatch(/electron-builder(?! --config licence-desk\.yml)/)
        expect(script, name).not.toMatch(/mac-unsigned|out\/main/)
      } else {
        expect(script, name).not.toMatch(/licence-desk|dist\/desk|desk:/)
      }
    }
  })
})
