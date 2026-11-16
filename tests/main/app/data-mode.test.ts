/**
 * The PC folder and the PC's data-mode file (P9.41; 07 §56.2, §57.2; OD-101).
 *
 * Every case runs with a pointer in the standard folder, and afterEach checks
 * that its bytes are as they were: neither module writes, renames or reads
 * the pointer. The last block pins who may import data-mode.ts.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DATA_MODE_FILE,
  DATA_MODE_IGNORED_WARNING,
  NEWER_VERSION_STOP,
  readDataMode,
  type DataModeReading
} from '@main/app/data-mode'
import { DATA_LOCATION_FILE } from '@main/app/paths'
import { PC_DIR_IGNORED_WARNING, THIS_PC_FOLDER, pcFolderFor } from '@main/app/pc-folder'

const ROOT = resolve(__dirname, '../../..')
const POINTER_TEXT = Buffer.from('{ "version": 1, "root": "D:\\\\Practice data" }\n', 'utf8')

const scratches: string[] = []
const pointers: Array<{ file: string; bytes: Buffer }> = []

/** A scratch appData whose standard folder, the PC folder, holds a pointer and nothing else. */
function appData(): { appData: string; pcFolder: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-pc-'))
  scratches.push(dir)
  const pcFolder = join(dir, 'AETERNA CRM')
  mkdirSync(pcFolder, { recursive: true })
  const file = join(pcFolder, DATA_LOCATION_FILE)
  writeFileSync(file, POINTER_TEXT)
  pointers.push({ file, bytes: Buffer.from(POINTER_TEXT) })
  return { appData: dir, pcFolder }
}

/** A PC folder with a data-mode file of this text (or a JSON value), and the file's path. */
function withModeFile(content: string | object): { pcFolder: string; file: string } {
  const { pcFolder } = appData()
  const file = join(pcFolder, DATA_MODE_FILE)
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  return { pcFolder, file }
}

afterEach(() => {
  for (const { file, bytes } of pointers.splice(0)) expect(readFileSync(file).equals(bytes), `${file} changed`).toBe(true)
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const SOURCE = false
const INSTALLED = true

describe('the PC folder', () => {
  it('is the standard folder in an installed copy, whatever the environment says, with a warning for AETERNA_PC_DIR', () => {
    const { appData: dir, pcFolder } = appData()
    const env = { AETERNA_PC_DIR: join(dir, 'pc-b'), AETERNA_DATA_DIR: join(dir, 'data') }
    expect(pcFolderFor(dir, env, INSTALLED)).toEqual({ folder: pcFolder, warnings: [PC_DIR_IGNORED_WARNING] })
  })

  it('gives no warning in an installed copy when AETERNA_PC_DIR is not set', () => {
    const { appData: dir, pcFolder } = appData()
    expect(pcFolderFor(dir, { AETERNA_DATA_DIR: join(dir, 'data') }, INSTALLED)).toEqual({ folder: pcFolder, warnings: [] })
    expect(pcFolderFor(dir, { AETERNA_PC_DIR: '  ' }, INSTALLED)).toEqual({ folder: pcFolder, warnings: [] })
  })

  it('is AETERNA_PC_DIR in a run from source, trimmed, ahead of AETERNA_DATA_DIR', () => {
    const { appData: dir } = appData()
    const pcB = join(dir, 'pc-b')
    expect(pcFolderFor(dir, { AETERNA_PC_DIR: ` ${pcB} `, AETERNA_DATA_DIR: join(dir, 'data') }, SOURCE)).toEqual({ folder: pcB, warnings: [] })
    expect(pcFolderFor(dir, { AETERNA_PC_DIR: 'pc-b' }, SOURCE).folder).toBe(resolve('pc-b'))
  })

  it('is .this-pc inside AETERNA_DATA_DIR in a run from source when AETERNA_PC_DIR is not set', () => {
    const { appData: dir } = appData()
    const data = join(dir, 'data')
    expect(pcFolderFor(dir, { AETERNA_DATA_DIR: data }, SOURCE)).toEqual({ folder: join(data, THIS_PC_FOLDER), warnings: [] })
    expect(pcFolderFor(dir, { AETERNA_PC_DIR: '', AETERNA_DATA_DIR: data }, SOURCE).folder).toBe(join(data, '.this-pc'))
  })

  it('is the standard folder in a run from source with neither variable set', () => {
    const { appData: dir, pcFolder } = appData()
    expect(pcFolderFor(dir, {}, SOURCE)).toEqual({ folder: pcFolder, warnings: [] })
    expect(pcFolderFor(dir, { AETERNA_PC_DIR: ' ', AETERNA_DATA_DIR: ' ' }, SOURCE)).toEqual({ folder: pcFolder, warnings: [] })
  })

  it('makes no folder', () => {
    const { appData: dir } = appData()
    const pcB = join(dir, 'pc-b')
    const data = join(dir, 'data')
    pcFolderFor(dir, { AETERNA_PC_DIR: pcB }, SOURCE)
    pcFolderFor(dir, { AETERNA_DATA_DIR: data }, SOURCE)
    expect(existsSync(pcB)).toBe(false)
    expect(existsSync(data)).toBe(false)
    expect(readdirSync(dir)).toEqual(['AETERNA CRM'])
  })
})

const ready = (way: number, mode: string, source: string, file: string, warnings: string[] = []): DataModeReading =>
  ({ state: 'ready', way, mode, source, file, warnings }) as DataModeReading

/** Reads the way and checks the data-mode file's bytes are what they were. */
function readKeeping(file: string, rootKind: 'local' | 'network', env: Record<string, string> = {}, packaged = SOURCE): DataModeReading {
  const before = readFileSync(file)
  const reading = readDataMode(dirname(file), rootKind, env, packaged)
  expect(readFileSync(file).equals(before), `${file} changed`).toBe(true)
  return reading
}

describe('the way, with no data-mode file', () => {
  it('is way 1 for a local root and way 2 for a network root, and nothing is written', () => {
    const { pcFolder } = appData()
    const file = join(pcFolder, DATA_MODE_FILE)
    expect(readDataMode(pcFolder, 'local', {}, SOURCE)).toEqual(ready(1, 'this-pc', 'derived', file))
    expect(readDataMode(pcFolder, 'network', {}, SOURCE)).toEqual(ready(2, 'network-folder', 'derived', file))
    expect(readDataMode(pcFolder, 'local', {}, INSTALLED)).toEqual(ready(1, 'this-pc', 'derived', file))
    expect(readdirSync(pcFolder)).toEqual([DATA_LOCATION_FILE])
  })

  it('is derived when the PC folder does not exist yet, and the folder is not made', () => {
    const { appData: dir } = appData()
    const pcFolder = join(dir, 'data', THIS_PC_FOLDER)
    expect(readDataMode(pcFolder, 'network', {}, SOURCE)).toEqual(ready(2, 'network-folder', 'derived', join(pcFolder, DATA_MODE_FILE)))
    expect(existsSync(join(dir, 'data'))).toBe(false)
  })
})

describe('the way, from the data-mode file', () => {
  it('is the mode the file names: cloud-folder is way 3, client and host way 4', () => {
    for (const [mode, way] of [
      ['cloud-folder', 3],
      ['client', 4],
      ['host', 4]
    ] as const) {
      const { file } = withModeFile({ version: 1, mode })
      expect(readKeeping(file, 'local')).toEqual(ready(way, mode, 'file', file))
    }
  })

  it('ignores extra fields', () => {
    const { file } = withModeFile({ version: 1, mode: 'cloud-folder', folder: 'C:\\Users\\jane\\OneDrive - Practice\\AETERNA', appVersion: '5.4.0', later: { pen: true } })
    expect(readKeeping(file, 'local')).toEqual(ready(3, 'cloud-folder', 'file', file))
    const client = withModeFile({ version: 1, mode: 'client', host: { name: 'Office PC', pin: 'abc' } })
    expect(readKeeping(client.file, 'local')).toEqual(ready(4, 'client', 'file', client.file))
  })

  it('reads a file saved with a byte-order mark', () => {
    const { file } = withModeFile(`\uFEFF${JSON.stringify({ version: 1, mode: 'host' })}`)
    expect(readKeeping(file, 'local')).toEqual(ready(4, 'host', 'file', file))
  })
})

describe('the stops, each leaving the file as it was', () => {
  const stopped = (reading: DataModeReading): Extract<DataModeReading, { state: 'stop' }> => {
    if (reading.state !== 'stop') throw new Error(`expected a stop, got way ${reading.way}`)
    return reading
  }

  it('stops for an unknown mode, with the words of 07 §57.2', () => {
    const { file } = withModeFile({ version: 1, mode: 'mirror' })
    const reading = stopped(readKeeping(file, 'local'))
    expect(reading.reason).toBe('newer-version')
    expect(reading.message).toBe('This PC was set up by a newer version of AETERNA CRM. Install the newest version.')
    expect(reading.file).toBe(file)
  })

  it('stops for an unknown version, naming the version to install when the file gives one', () => {
    const { file } = withModeFile({ version: 2, mode: 'host', appVersion: '6.0.0' })
    const reading = stopped(readKeeping(file, 'local'))
    expect(reading.reason).toBe('newer-version')
    expect(reading.message).toBe(`${NEWER_VERSION_STOP} Install version 6.0.0 or later.`)
  })

  it('never repeats an appVersion that is not a version', () => {
    const { file } = withModeFile({ version: 3, mode: 'host', appVersion: 'call 0800 000 000' })
    expect(stopped(readKeeping(file, 'local')).message).toBe(`${NEWER_VERSION_STOP} Install the newest version.`)
  })

  it('counts a missing or non-numeric version, and JSON that is not an object, as unknown', () => {
    for (const content of [{ mode: 'host' }, { version: '1', mode: 'host' }, { version: 1 }, 'null', '[]', '"host"', '1']) {
      const { file } = withModeFile(content)
      expect(stopped(readKeeping(file, 'local')).reason, String(JSON.stringify(content))).toBe('newer-version')
    }
  })

  it('stops for text that is not JSON, naming the file', () => {
    const { file } = withModeFile('{ version: 1, mode: host')
    const reading = stopped(readKeeping(file, 'local'))
    expect(reading.reason).toBe('not-json')
    expect(reading.message).toBe(`${file} could not be read: it is not valid JSON.`)
    const empty = withModeFile('')
    expect(stopped(readKeeping(empty.file, 'network')).reason).toBe('not-json')
  })

  it('stops for a file that is there but cannot be read, naming it', () => {
    const { pcFolder } = appData()
    const file = join(pcFolder, DATA_MODE_FILE)
    mkdirSync(file)
    const reading = stopped(readDataMode(pcFolder, 'local', {}, SOURCE))
    expect(reading.reason).toBe('unreadable')
    expect(reading.message.startsWith(`${file} could not be read: `)).toBe(true)
    expect(readdirSync(file)).toEqual([])
  })

  it('stops for client or host with a network root, with the reason', () => {
    const host = withModeFile({ version: 1, mode: 'host' })
    const hostStop = stopped(readKeeping(host.file, 'network'))
    expect(hostStop.reason).toBe('needs-local-root')
    expect(hostStop.message).toMatch(/practice's host.*shared network folder/)
    const client = withModeFile({ version: 1, mode: 'client', host: 'Office PC' })
    const clientStop = stopped(readKeeping(client.file, 'network'))
    expect(clientStop.reason).toBe('needs-local-root')
    expect(clientStop.message).toMatch(/use the practice's host.*shared network folder/)
    expect(clientStop.message).not.toBe(hostStop.message)
  })
})

describe('AETERNA_DATA_MODE', () => {
  it('stands in for the file in a run from source, which is then not read', () => {
    const { pcFolder } = appData()
    const file = join(pcFolder, DATA_MODE_FILE)
    expect(readDataMode(pcFolder, 'local', { AETERNA_DATA_MODE: ' host ' }, SOURCE)).toEqual(ready(4, 'host', 'override', file))
    const broken = withModeFile('not JSON at all')
    expect(readKeeping(broken.file, 'local', { AETERNA_DATA_MODE: 'cloud-folder' })).toEqual(ready(3, 'cloud-folder', 'override', broken.file))
    const client = withModeFile({ version: 1, mode: 'client' })
    expect(readKeeping(client.file, 'local', { AETERNA_DATA_MODE: 'host' })).toEqual(ready(4, 'host', 'override', client.file))
  })

  it('is judged as the file would be: client or host with a network root stops', () => {
    const { pcFolder } = appData()
    const reading = readDataMode(pcFolder, 'network', { AETERNA_DATA_MODE: 'client' }, SOURCE)
    expect(reading.state === 'stop' && reading.reason).toBe('needs-local-root')
  })

  it('stops for a value that is not one of the three modes, naming the variable', () => {
    const { pcFolder } = appData()
    for (const value of ['this-pc', 'network-folder', 'Host', '4']) {
      const reading = readDataMode(pcFolder, 'local', { AETERNA_DATA_MODE: value }, SOURCE)
      expect(reading.state === 'stop' && reading.reason, value).toBe('unknown-override')
      expect(reading.state === 'stop' && reading.message, value).toBe(`AETERNA_DATA_MODE is "${value}", which is not one of: cloud-folder, client, host.`)
    }
    expect(readdirSync(pcFolder)).toEqual([DATA_LOCATION_FILE])
  })

  it('counts a blank value as not set', () => {
    const { pcFolder } = appData()
    expect(readDataMode(pcFolder, 'network', { AETERNA_DATA_MODE: '  ' }, SOURCE)).toEqual(ready(2, 'network-folder', 'derived', join(pcFolder, DATA_MODE_FILE)))
    expect(readDataMode(pcFolder, 'local', { AETERNA_DATA_MODE: '' }, INSTALLED)).toEqual(ready(1, 'this-pc', 'derived', join(pcFolder, DATA_MODE_FILE)))
  })

  it('is ignored by an installed copy, which reads its file and returns a warning line', () => {
    const { pcFolder } = appData()
    const file = join(pcFolder, DATA_MODE_FILE)
    expect(readDataMode(pcFolder, 'local', { AETERNA_DATA_MODE: 'host' }, INSTALLED)).toEqual(ready(1, 'this-pc', 'derived', file, [DATA_MODE_IGNORED_WARNING]))
    const cloud = withModeFile({ version: 1, mode: 'cloud-folder' })
    expect(readKeeping(cloud.file, 'local', { AETERNA_DATA_MODE: 'client' }, INSTALLED)).toEqual(ready(3, 'cloud-folder', 'file', cloud.file, [DATA_MODE_IGNORED_WARNING]))
    const bad = withModeFile({ version: 9, mode: 'host' })
    const reading = readKeeping(bad.file, 'local', { AETERNA_DATA_MODE: 'host' }, INSTALLED)
    expect(reading.state).toBe('stop')
    expect(reading.warnings).toEqual([DATA_MODE_IGNORED_WARNING])
  })
})

// ── Who may read the way ─────────────────────────────────────────────────────

const DATA_MODE_MODULE = 'src/main/app/data-mode'
const MODULES = ['src/main/app/data-mode.ts', 'src/main/app/pc-folder.ts']

/** Every .ts and .tsx file under a folder of the repository, as a path from its root with forward slashes. */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path] : []
  })
}

const ALIASES: ReadonlyArray<readonly [string, string]> = [
  ['@main/', 'src/main/'],
  ['@shared/', 'src/shared/'],
  ['@renderer/', 'src/renderer/src/']
]

/** The module a specifier names, as a path from the repository's root without its extension; null for a package. */
function moduleOf(fromFile: string, specifier: string): string | null {
  const alias = ALIASES.find(([prefix]) => specifier.startsWith(prefix))
  let path: string
  if (alias) path = alias[1] + specifier.slice(alias[0].length)
  else if (specifier.startsWith('.')) path = relative(ROOT, resolve(ROOT, dirname(fromFile), specifier)).split(sep).join('/')
  else return null
  return path.replace(/\.(?:[cm]?[jt]sx?)$/, '')
}

/** What a file imports, re-exports, `import()`s or `require`s, as modules. */
function importsOf(file: string): string[] {
  const { importedFiles } = ts.preProcessFile(readFileSync(join(ROOT, file), 'utf8'), true, true)
  return importedFiles.map((f) => moduleOf(file, f.fileName)).filter((m): m is string => m !== null)
}

const mayReadTheWay = (file: string): boolean => file === 'src/main/index.ts' || file.startsWith('src/main/startup/')

describe('who may read the way', () => {
  it('reads imports of every kind, relative and through an alias', () => {
    expect(importsOf('src/main/startup/sync-guard.ts')).toEqual(expect.arrayContaining(['src/main/app/paths', 'src/shared/product']))
    expect(moduleOf('src/main/ipc/x.ts', '../app/data-mode.js')).toBe(DATA_MODE_MODULE)
    expect(moduleOf('src/renderer/src/x.tsx', '@main/app/data-mode')).toBe(DATA_MODE_MODULE)
    expect(moduleOf('src/main/x.ts', 'node:fs')).toBeNull()
    const text = "export * from './data-mode'\nconst m = await import('./data-mode')\nconst r = require('./data-mode')\nimport type { DataMode } from './data-mode'\n"
    const found = ts.preProcessFile(text, true, true).importedFiles.map((f) => moduleOf('src/main/app/x.ts', f.fileName))
    expect(found).toEqual([DATA_MODE_MODULE, DATA_MODE_MODULE, DATA_MODE_MODULE, DATA_MODE_MODULE])
  })

  it('is read only by src/main/index.ts and src/main/startup/**', () => {
    const files = sources('src')
    expect(files).toContain('src/main/index.ts')
    const importers = files.filter((file) => importsOf(file).includes(DATA_MODE_MODULE))
    expect(importers.filter((file) => !mayReadTheWay(file))).toEqual([])
  })

  it('leaves the pointer to paths.ts: neither module names it or the functions that read it', () => {
    for (const file of MODULES) {
      const text = readFileSync(join(ROOT, file), 'utf8')
      expect(text, file).not.toMatch(/data-location|DATA_LOCATION_FILE|dataLocationFile|readDataLocation|parseDataLocation|resolveDataRoot/)
      expect(text, file).not.toMatch(/\b(?:writeFileSync|renameSync|appendFileSync|mkdirSync|rmSync|unlinkSync|copyFileSync)\b/)
    }
  })
})
