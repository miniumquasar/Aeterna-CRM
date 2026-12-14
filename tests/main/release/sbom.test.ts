/**
 * The release domain: the installer's SBOM (scripts/release/sbom.mjs, docs/06_Plan.md P4.27, GAP-TRD-04). What
 * ships is read from the packaged app's app.asar, Electron, and the devDependencies the source imports (Vite bundles
 * them into out/); each comes with npm's own record of it, and a shipped package npm has no record of stops the run.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// @ts-expect-error — a plain .mjs script
import { writeChecksums } from '../../../scripts/release/checksums.mjs'
// @ts-expect-error — a plain .mjs script
import { asarHeader, bundledPackages, importedNames, packedPackages, packedPlaces, shippedBom } from '../../../scripts/release/sbom.mjs'

const ROOT = resolve(__dirname, '../../..')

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

type Node = { files?: Record<string, Node>; offset?: string; size?: number; unpacked?: boolean }

/** An app.asar as electron-builder writes one (a pickled JSON index, then the files), the unpacked ones beside it. */
function writeAsar(dir: string, files: Record<string, { text: string; unpacked?: boolean }>): string {
  const index: Node = { files: {} }
  const chunks: Buffer[] = []
  let offset = 0
  for (const [path, { text, unpacked }] of Object.entries(files)) {
    const parts = path.split('/')
    let node = index
    for (const part of parts.slice(0, -1)) node = (node.files ??= {})[part] ??= { files: {} }
    const data = Buffer.from(text)
    const folder = (node.files ??= {})
    if (unpacked) {
      folder[parts[parts.length - 1]] = { size: data.length, unpacked: true }
      mkdirSync(dirname(join(dir, 'app.asar.unpacked', path)), { recursive: true })
      writeFileSync(join(dir, 'app.asar.unpacked', path), data)
    } else {
      folder[parts[parts.length - 1]] = { size: data.length, offset: String(offset) }
      chunks.push(data)
      offset += data.length
    }
  }
  const json = Buffer.from(JSON.stringify(index))
  const header = Buffer.alloc(8 + Math.ceil(json.length / 4) * 4)
  header.writeUInt32LE(header.length - 4, 0)
  header.writeUInt32LE(json.length, 4)
  json.copy(header, 8)
  const size = Buffer.alloc(8)
  size.writeUInt32LE(4, 0)
  size.writeUInt32LE(header.length, 4)
  writeFileSync(join(dir, 'app.asar'), Buffer.concat([size, header, ...chunks]))
  return join(dir, 'app.asar')
}

const manifest = (name: string, version: string): { text: string } => ({ text: JSON.stringify({ name, version, main: 'index.js' }) })

describe('what the packaged app holds', () => {
  it('reads each package packed in app.asar, scoped, nested and unpacked ones too, by the name and version its package.json gives', () => {
    const dir = tempDir('sbom-asar-')
    const asar = writeAsar(dir, {
      'package.json': manifest('aeterna-crm', '5.1.0'),
      'out/main/index.js': { text: 'console.log(1)' },
      'node_modules/exceljs/package.json': manifest('exceljs', '4.4.0'),
      'node_modules/exceljs/index.js': { text: 'module.exports = {}' },
      'node_modules/exceljs/node_modules/uuid/package.json': manifest('uuid', '8.3.2'),
      'node_modules/@fast-csv/parse/package.json': manifest('@fast-csv/parse', '4.3.6'),
      'node_modules/better-sqlite3-multiple-ciphers/package.json': { ...manifest('better-sqlite3-multiple-ciphers', '12.4.1'), unpacked: true },
      'node_modules/better-sqlite3-multiple-ciphers/build/Release/better_sqlite3.node': { text: 'binary', unpacked: true },
      'node_modules/.bin/uuid': { text: '#!/usr/bin/env node' }
    })
    expect(asarHeader(readFileSync(asar)).files?.out?.files?.main?.files?.['index.js']?.size).toBe(14)
    expect(packedPlaces(asarHeader(readFileSync(asar)))).toEqual([
      'node_modules/@fast-csv/parse',
      'node_modules/better-sqlite3-multiple-ciphers',
      'node_modules/exceljs',
      'node_modules/exceljs/node_modules/uuid'
    ])
    expect(packedPackages(asar)).toEqual(['@fast-csv/parse@4.3.6', 'better-sqlite3-multiple-ciphers@12.4.1', 'exceljs@4.4.0', 'uuid@8.3.2'])
  })
})

describe('what Vite bundles into the screens', () => {
  it('reads the packages the source imports by name, but not an import of types alone', () => {
    const texts = [
      "import { useQuery } from '@tanstack/react-query'\nimport type { Page } from 'playwright'\nimport './styles.css'",
      "import React, {\n  useState,\n  useEffect\n} from 'react'\nexport { create } from 'zustand/middleware'",
      "import type {\n  Bom\n} from 'cyclonedx'\nconst charts = await import('recharts')\nimport 'electron'; import { join } from '../lib/path'"
    ]
    expect(importedNames(texts)).toEqual(['@tanstack/react-query', 'electron', 'react', 'recharts', 'zustand'])
  })

  it('lists each devDependency the source imports, but Electron, with what it depends on as package-lock.json places it, an installed optional one too, type packages left out', () => {
    const lock = {
      '': { dependencies: { exceljs: '^4' }, devDependencies: { react: '^18', electron: '^42', vitest: '^3', '@types/react': '^18' } },
      'node_modules/react': { version: '18.3.1', dependencies: { 'loose-envify': '^1', 'js-tokens': '^3', '@types/prop-types': '*' }, optionalDependencies: { fsevents: '^2', 'object-assign': '^4' } },
      'node_modules/react/node_modules/js-tokens': { version: '3.0.2' },
      'node_modules/loose-envify': { version: '1.4.0', dependencies: { 'js-tokens': '^4' } },
      'node_modules/js-tokens': { version: '4.0.0' },
      'node_modules/object-assign': { version: '4.1.1', optional: true },
      'node_modules/@types/prop-types': { version: '15.7.15' },
      'node_modules/electron': { version: '42.11.18', dependencies: { 'extract-zip': '^2' } },
      'node_modules/extract-zip': { version: '2.0.1' },
      'node_modules/vitest': { version: '3.2.4' },
      'node_modules/exceljs': { version: '4.4.0' }
    }
    expect(bundledPackages(lock, ['electron', 'exceljs', 'node:path', 'react']).sort()).toEqual(['js-tokens@3.0.2', 'js-tokens@4.0.0', 'loose-envify@1.4.0', 'object-assign@4.1.1', 'react@18.3.1'])
  })

  it('on this repository, lists the screens’ libraries and no build or test tool', () => {
    const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')).packages
    const src = readdirSync(join(ROOT, 'src'), { withFileTypes: true, recursive: true }).filter((e) => e.isFile() && /\.tsx?$/.test(e.name))
    const bundled: string[] = bundledPackages(lock, importedNames(src.map((e) => readFileSync(join(e.parentPath, e.name), 'utf8'))))
    const names = new Set(bundled.map((p) => p.slice(0, p.lastIndexOf('@'))))
    for (const name of ['react', 'react-dom', 'recharts', 'zustand', '@tanstack/react-query']) expect(names).toContain(name)
    for (const name of ['electron', 'vite', 'vitest', 'typescript', 'electron-vite', 'electron-builder', 'playwright']) expect(names).not.toContain(name)
    expect([...names].filter((n) => n.startsWith('@types/'))).toEqual([])
  })
})

describe('the SBOM written from npm’s records', () => {
  // npm's shape: a package installed in two places is listed twice under one bom-ref, in components and in
  // dependencies, each with its place; a copy only dev tools use is "optional" and marked development.
  const at = (path: string, dev = false): { name: string; value: string }[] => [
    { name: 'cdx:npm:package:path', value: path },
    ...(dev ? [{ name: 'cdx:npm:package:development', value: 'true' }] : [])
  ]
  const whole = {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    metadata: { component: { 'bom-ref': 'aeterna-crm@5.1.0', type: 'library', name: 'aeterna-crm', version: '5.1.0' } },
    components: [
      { 'bom-ref': 'zod@3.25.76', name: 'zod', version: '3.25.76', scope: 'required', properties: at('node_modules/zod') },
      { 'bom-ref': 'exceljs@4.4.0', name: 'exceljs', version: '4.4.0', scope: 'optional', properties: at('node_modules/vitest/node_modules/exceljs', true) },
      { 'bom-ref': 'exceljs@4.4.0', name: 'exceljs', version: '4.4.0', scope: 'required', properties: at('node_modules/exceljs') },
      { 'bom-ref': 'react@18.3.1', name: 'react', version: '18.3.1', scope: 'optional', properties: at('node_modules/react', true) },
      { 'bom-ref': 'vitest@3.2.4', name: 'vitest', version: '3.2.4', scope: 'optional', properties: at('node_modules/vitest', true) }
    ],
    dependencies: [
      { ref: 'aeterna-crm@5.1.0', dependsOn: ['exceljs@4.4.0', 'react@18.3.1', 'vitest@3.2.4'] },
      { ref: 'exceljs@4.4.0', dependsOn: ['vitest@3.2.4'] },
      { ref: 'exceljs@4.4.0', dependsOn: ['zod@3.25.76', 'react@18.3.1'] },
      { ref: 'react@18.3.1' },
      { ref: 'vitest@3.2.4', dependsOn: ['zod@3.25.76'] },
      { ref: 'zod@3.25.76' }
    ]
  }
  const app = { type: 'application', name: 'AETERNA CRM', version: '5.1.0' }
  type Listed = { 'bom-ref': string; scope?: string; properties?: { name: string; value: string }[] }

  it('keeps each package that ships once, the copy the app uses, marked required, with one entry of the links among them, and names the app', () => {
    const bom = shippedBom(whole, ['zod@3.25.76', 'react@18.3.1', 'exceljs@4.4.0', 'exceljs@4.4.0'], app)
    expect(bom.components.map((c: Listed) => [c['bom-ref'], c.scope, c.properties])).toEqual([
      ['exceljs@4.4.0', 'required', at('node_modules/exceljs')],
      ['react@18.3.1', 'required', at('node_modules/react')],
      ['zod@3.25.76', 'required', at('node_modules/zod')]
    ])
    expect(bom.dependencies).toEqual([
      { ref: 'aeterna-crm@5.1.0', dependsOn: ['exceljs@4.4.0', 'react@18.3.1'] },
      { ref: 'exceljs@4.4.0', dependsOn: ['react@18.3.1', 'zod@3.25.76'] },
      { ref: 'react@18.3.1', dependsOn: [] },
      { ref: 'zod@3.25.76', dependsOn: [] }
    ])
    expect(bom.metadata.component).toEqual({ 'bom-ref': 'aeterna-crm@5.1.0', type: 'application', name: 'AETERNA CRM', version: '5.1.0' })
    expect(bom.specVersion).toBe('1.5')
  })

  it('stops, naming them, when npm has no record of a package that ships', () => {
    expect(() => shippedBom(whole, ['zod@3.25.76', 'react@18.2.0', 'electron@42.11.18'], app)).toThrow('npm sbom has no record of 2 package(s) that ship: electron@42.11.18, react@18.2.0')
  })
})

describe('the command started through a link (P4.27j)', () => {
  /** Links into the repository, each taken away by itself first: on Windows a recursive removal goes through a junction and empties what it names. */
  const links: string[] = []
  afterEach(() => {
    for (const link of links.splice(0)) unlinkSync(link)
  })

  it('runs through a symlinked folder (a junction on Windows) as by its own path, printing its usage line and exiting 2, never exiting 0 without a word', () => {
    const link = join(tempDir('sbom-link-'), 'release')
    symlinkSync(join(ROOT, 'scripts', 'release'), link, 'junction')
    links.push(link)
    const usage = 'Usage: node scripts/release/sbom.mjs <unpacked app folder> <output folder>\n'
    for (const script of [join(ROOT, 'scripts', 'release', 'sbom.mjs'), join(link, 'sbom.mjs')]) {
      const r = spawnSync(process.execPath, [script], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } })
      expect([script, r.status, `${r.stdout}${r.stderr}`]).toEqual([script, 2, usage])
    }
  })
})

describe('the SBOM in the release', () => {
  const wf = readFileSync(join(ROOT, '.github/workflows/build.yml'), 'utf8')
  const windows = /^ {2}windows:\n((?: {4}.*\n|\n)+)/m.exec(wf)?.[1] ?? ''

  it('is written by the Windows job after packaging, into release/, and kept in the same download as the installer and its checksums', () => {
    const step = '\n      - name: Write the SBOM, the packages the installer ships (CycloneDX)\n        run: node scripts/release/sbom.mjs release/win-unpacked release\n'
    const upload = /- name: Keep the installer, its checksums and its SBOM as this run's download\n(?: {8}.*\n)*? {8}with:\n {10}name: AETERNA-CRM-windows-x64\n {10}path: \|\n((?: {12}.*\n)+)/.exec(windows)
    expect(windows.indexOf(step)).toBeGreaterThan(windows.indexOf('--win --publish never'))
    expect(upload?.[1]).toBe('            release/*.exe\n            release/SHA256SUMS.txt\n            release/*.cdx.json\n')
    expect(windows.indexOf(upload?.[0] ?? '\0')).toBeGreaterThan(windows.indexOf(step))
  })

  it('is not in SHA256SUMS.txt, which lists the installers a firm checks before installing (docs/RELEASING.md)', async () => {
    const dir = tempDir('sbom-release-')
    writeFileSync(join(dir, 'AETERNA CRM Setup 5.1.0.exe'), 'installer bytes')
    writeFileSync(join(dir, 'AETERNA CRM 5.1.0 SBOM.cdx.json'), '{}')
    expect(await writeChecksums(dir)).toEqual([`${createHash('sha256').update('installer bytes').digest('hex')}  AETERNA CRM Setup 5.1.0.exe`])
  })
})
