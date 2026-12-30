import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DATA_LOCATION_FILE,
  DATABASE_FILE,
  dataLocationFile,
  dataPathsFor,
  dataRootDigest,
  dataRootKind,
  ensureDataFolders,
  isUncPath,
  KEY_FILE,
  parseDataLocation,
  PC_KEYS_FOLDER,
  readDataLocation,
  resolveDataRoot,
  ROOT_KIND_IGNORED_WARNING,
  type DataPathsOptions,
  type RootKindOptions,
  type RootProbe
} from '@main/app/paths'
import { KeyFileError, loadOrCreateDatabaseKey } from '@main/db/key-file'
import { crashFolderFor } from '@main/system/crash-reports'

const scratches: string[] = []
function appDataWith(pointer?: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'aeterna-appdata-'))
  scratches.push(dir)
  if (pointer !== undefined) {
    mkdirSync(join(dir, 'AETERNA CRM'), { recursive: true })
    writeFileSync(join(dir, 'AETERNA CRM', DATA_LOCATION_FILE), pointer)
  }
  return dir
}

afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const windows = (mapped: string[] = []): RootProbe => ({ platform: 'win32', isNetworkDrive: (d) => mapped.includes(d) })

describe('the data-location pointer', () => {
  it('lives in the default folder under appData', () => {
    expect(dataLocationFile('/home/u/.config')).toBe(join('/home/u/.config', 'AETERNA CRM', 'data-location.json'))
  })

  it('gives the default root when there is no pointer', () => {
    const appData = appDataWith()
    expect(readDataLocation(appData)).toBeNull()
    expect(resolveDataRoot(appData, {})).toBe(join(appData, 'AETERNA CRM'))
  })

  it('names the root when there is one', () => {
    const appData = appDataWith(JSON.stringify({ version: 1, root: '\\\\office-nas\\practice\\AETERNA CRM' }))
    expect(resolveDataRoot(appData, {})).toBe('\\\\office-nas\\practice\\AETERNA CRM')
  })

  it('loses to AETERNA_DATA_DIR', () => {
    const appData = appDataWith(JSON.stringify({ version: 1, root: 'D:\\Practice' }))
    expect(resolveDataRoot(appData, { AETERNA_DATA_DIR: '/tmp/smoke-1' })).toBe('/tmp/smoke-1')
    expect(resolveDataRoot(appData, { AETERNA_DATA_DIR: '  ' })).toBe('D:\\Practice')
  })

  it('stops start-up when it cannot be read, rather than open an empty practice', () => {
    expect(() => resolveDataRoot(appDataWith('{ not json'), {})).toThrow(/not valid JSON/)
    expect(() => parseDataLocation(JSON.stringify({ version: 2, root: 'D:\\Practice' }))).toThrow(/not version 1/)
    expect(() => parseDataLocation(JSON.stringify({ version: 1, root: 'relative\\folder' }))).toThrow(/full folder path/)
    expect(() => parseDataLocation(JSON.stringify({ version: 1 }))).toThrow(/full folder path/)
    expect(() => parseDataLocation('null')).toThrow(/not version 1/)
  })

  it('accepts drive, UNC and POSIX roots, trimmed', () => {
    expect(parseDataLocation(JSON.stringify({ version: 1, root: ' E:\\Data ' }))).toEqual({ version: 1, root: 'E:\\Data' })
    expect(parseDataLocation(JSON.stringify({ version: 1, root: '//nas/share' })).root).toBe('//nas/share')
    expect(parseDataLocation(JSON.stringify({ version: 1, root: '/srv/aeterna' })).root).toBe('/srv/aeterna')
  })
})

describe("the data root's kind", () => {
  it('is network for a UNC path, on any platform', () => {
    expect(dataRootKind('\\\\office-nas\\practice', windows())).toBe('network')
    expect(dataRootKind('//office-nas/practice', windows())).toBe('network')
    expect(dataRootKind('\\\\?\\UNC\\office-nas\\practice', windows())).toBe('network')
    expect(dataRootKind('\\\\office-nas\\practice', { platform: 'linux', isNetworkDrive: () => true })).toBe('network')
    expect(dataPathsFor('\\\\office-nas\\practice\\AETERNA CRM', windows()).kind).toBe('network')
  })

  it('is network for a mapped network drive', () => {
    expect(dataRootKind('Z:\\AETERNA CRM', windows(['Z:']))).toBe('network')
    expect(dataRootKind('z:/AETERNA CRM', windows(['Z:']))).toBe('network')
    expect(dataRootKind('\\\\?\\Z:\\AETERNA CRM', windows(['Z:']))).toBe('network')
  })

  it('is local for a local drive or folder', () => {
    expect(dataRootKind('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', windows(['Z:']))).toBe('local')
    expect(dataRootKind('\\\\?\\C:\\Data', windows(['Z:']))).toBe('local')
    expect(dataRootKind('\\\\.\\PhysicalDrive0', windows())).toBe('local')
    expect(dataRootKind('/home/u/.config/AETERNA CRM', { platform: 'linux', isNetworkDrive: () => true })).toBe('local')
    expect(dataPathsFor('/data').kind).toBe('local')
  })

  it('tells UNC paths from device and long-path prefixes', () => {
    expect(isUncPath('\\\\server\\share')).toBe(true)
    expect(isUncPath('\\\\?\\C:\\x')).toBe(false)
    expect(isUncPath('\\\\.\\pipe\\x')).toBe(false)
    expect(isUncPath('C:\\x')).toBe(false)
    expect(isUncPath('\\x')).toBe(false)
  })
})

describe('a share mounted on a Mac, with the networkFolders switch (P9.45)', () => {
  const home = homedir()
  /** Devices a fake Mac reports: the home folder and the system disk are 1, a mounted share 7. */
  const devices: Record<string, number> = {
    [home]: 1,
    '/': 1,
    '/Users/a/Library/Application Support': 1,
    '/Volumes': 1,
    '/Volumes/office-nas': 7
  }
  const on: RootKindOptions = { networkFolders: true }

  /**
   * A Mac probe that records every path it is asked about. `null` gives one
   * with no `deviceOf` at all; `undefined` can't, since it takes the default.
   */
  function mac(deviceOf: ((path: string) => number | null) | null = (path) => devices[path] ?? null): { probe: RootProbe; asked: string[] } {
    const asked: string[] = []
    const probe: RootProbe = {
      platform: 'darwin',
      isNetworkDrive: () => {
        throw new Error('a Mac has no drive letters')
      },
      deviceOf: deviceOf
        ? (path) => {
            asked.push(path)
            return deviceOf(path)
          }
        : undefined
    }
    return { probe, asked }
  }

  it('is network for a root on another device from the home folder, judged by its deepest existing part', () => {
    const { probe, asked } = mac()
    expect(dataRootKind('/Volumes/office-nas/practice/AETERNA CRM', probe, on)).toBe('network')
    expect(asked).toEqual([home, '/Volumes/office-nas/practice/AETERNA CRM', '/Volumes/office-nas/practice', '/Volumes/office-nas'])
    expect(dataRootKind('/Volumes/office-nas', probe, on)).toBe('network')
  })

  it("stays local for a root on the home folder's device", () => {
    const { probe } = mac()
    expect(dataRootKind('/Users/a/Library/Application Support/AETERNA CRM', probe, on)).toBe('local')
    expect(dataRootKind('/Users/a/Library/Application Support', probe, on)).toBe('local')
    expect(dataRootKind('/Volumes/not-mounted/AETERNA CRM', probe, on)).toBe('local')
  })

  it("is network when a device can't be read", () => {
    const denied = (path: string): number | null => {
      if (path.startsWith('/Volumes/locked')) throw Object.assign(new Error('permission denied'), { code: 'EACCES' })
      return devices[path] ?? null
    }
    expect(dataRootKind('/Volumes/locked/AETERNA CRM', mac(denied).probe, on)).toBe('network')
    expect(dataRootKind('/Users/a/AETERNA CRM', mac((path) => (path === home ? null : 1)).probe, on)).toBe('network')
    expect(dataRootKind('/nothing/here', mac((path) => (path === home ? 1 : null)).probe, on)).toBe('network')
    expect(dataRootKind('/Users/a/Library/Application Support/AETERNA CRM', mac(null).probe, on)).toBe('network')
  })

  it('is network for a UNC path, as before, without asking for a device', () => {
    const { probe, asked } = mac()
    expect(dataRootKind('//office-nas/practice', probe, on)).toBe('network')
    expect(asked).toEqual([])
  })

  it("is today's with the switch off, and asks nothing", () => {
    const { probe, asked } = mac()
    for (const options of [undefined, {}, { networkFolders: false }]) {
      expect(dataRootKind('/Volumes/office-nas/AETERNA CRM', probe, options)).toBe('local')
      expect(dataRootKind('/Users/a/Library/Application Support/AETERNA CRM', probe, options)).toBe('local')
      expect(dataRootKind('//office-nas/practice', probe, options)).toBe('network')
      expect(dataPathsFor('/Volumes/office-nas/AETERNA CRM', probe).kind).toBe('local')
    }
    expect(asked).toEqual([])
  })

  it("is today's on Windows and Linux whatever the switch, and the Windows probe is asked nothing new", () => {
    for (const options of [{}, on]) {
      const asked: string[] = []
      const deviceOf = (path: string): number | null => {
        asked.push(path)
        return 9
      }
      const win: RootProbe = { ...windows(['Z:']), deviceOf }
      expect(dataRootKind('Z:\\AETERNA CRM', win, options)).toBe('network')
      expect(dataRootKind('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', win, options)).toBe('local')
      expect(dataRootKind('\\\\office-nas\\practice', win, options)).toBe('network')
      const linux: RootProbe = { platform: 'linux', isNetworkDrive: () => true, deviceOf }
      expect(dataRootKind('/mnt/office-nas/AETERNA CRM', linux, options)).toBe('local')
      expect(dataRootKind('/home/u/.config/AETERNA CRM', linux, options)).toBe('local')
      expect(asked).toEqual([])
    }
  })

  it("keeps a scratch folder under this PC's temporary folder local with the host's own probe", () => {
    const scratch = appDataWith()
    expect(dataRootKind(join(scratch, 'AETERNA CRM', 'not yet made'), undefined, on)).toBe('local')
  })
})

describe('AETERNA_ROOT_KIND (P9.45)', () => {
  const linux: RootProbe = { platform: 'linux', isNetworkDrive: () => false }
  const env = { AETERNA_ROOT_KIND: 'network' }

  it('forces network in a run from source, with the switch on', () => {
    expect(dataRootKind('/home/u/.config/AETERNA CRM', linux, { networkFolders: true, env })).toBe('network')
    expect(dataRootKind('C:\\Data', windows(), { networkFolders: true, env: { AETERNA_ROOT_KIND: ' network ' }, packaged: false })).toBe('network')
  })

  it('is ignored, with a warning, in an installed copy', () => {
    const warnings: string[] = []
    expect(dataRootKind('C:\\Data', windows(), { networkFolders: true, env, packaged: true, warn: (m) => warnings.push(m) })).toBe('local')
    expect(dataRootKind('\\\\office-nas\\practice', windows(), { networkFolders: true, env, packaged: true, warn: (m) => warnings.push(m) })).toBe(
      'network'
    )
    expect(warnings).toEqual([ROOT_KIND_IGNORED_WARNING, ROOT_KIND_IGNORED_WARNING])
  })

  it('is not read with the switch off', () => {
    const warnings: string[] = []
    expect(dataRootKind('/home/u/.config/AETERNA CRM', linux, { env })).toBe('local')
    expect(dataRootKind('C:\\Data', windows(), { networkFolders: false, env, packaged: true, warn: (m) => warnings.push(m) })).toBe('local')
    expect(warnings).toEqual([])
  })

  it('is ignored, with a warning, when it is not network', () => {
    const warnings: string[] = []
    expect(dataRootKind('C:\\Data', windows(), { networkFolders: true, env: { AETERNA_ROOT_KIND: 'local' }, warn: (m) => warnings.push(m) })).toBe('local')
    expect(dataRootKind('C:\\Data', windows(), { networkFolders: true, env: { AETERNA_ROOT_KIND: '  ' }, warn: (m) => warnings.push(m) })).toBe('local')
    expect(warnings).toEqual(['AETERNA_ROOT_KIND is "local", which is not network, so it is ignored.'])
  })
})

describe("a network folder's database key, with the networkFolders switch (P9.46)", () => {
  const pcFolder = join('/pc', 'AETERNA CRM')
  const on: DataPathsOptions = { networkFolders: true, pcFolder }
  /** 16 hex characters of the SHA-256 of a real path's text, as the acceptance gives it. */
  const digestOf = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16)
  const keyIn = (folder: string, text: string): string => join(folder, 'keys', `database-key-${digestOf(text)}.json`)

  /** A Windows PC where Z: is mapped to \\office-nas\practice, recording every real path asked for. */
  function mappedPc(): { probe: RootProbe; asked: string[] } {
    const asked: string[] = []
    const probe: RootProbe = {
      ...windows(['Z:']),
      realPath: (path) => {
        asked.push(path)
        const lower = path.toLowerCase()
        if (lower === 'z:\\') return '\\\\Office-NAS\\Practice\\'
        if (lower.startsWith('\\\\office-nas\\practice\\aeterna crm')) return '\\\\office-nas\\practice\\AETERNA CRM'
        if (lower.startsWith('z:\\aeterna crm')) return '\\\\Office-NAS\\Practice\\AETERNA CRM'
        return null
      }
    }
    return { probe, asked }
  }

  it("keeps a network root's key in the PC folder, named by its real path, case-folded on Windows", () => {
    const { probe } = mappedPc()
    const expected = keyIn(pcFolder, '\\\\office-nas\\practice\\aeterna crm')
    for (const root of ['Z:\\AETERNA CRM', 'z:\\aeterna crm\\', '\\\\OFFICE-NAS\\practice\\AETERNA CRM', '\\\\?\\UNC\\office-nas\\practice\\AETERNA CRM']) {
      const paths = dataPathsFor(root, probe, on)
      expect(paths.kind).toBe('network')
      expect(paths.keyFile).toBe(expected)
      expect(paths.database).toBe(join(root, DATABASE_FILE))
    }
    expect(dataRootDigest('Z:\\AETERNA CRM', probe)).toBe(digestOf('\\\\office-nas\\practice\\aeterna crm'))
  })

  it('names a root not made yet as it will be once it is, and without a real path by the root as given', () => {
    const { probe } = mappedPc()
    const unc = '\\\\office-nas\\practice\\new\\aeterna crm'
    expect(dataPathsFor('Z:\\New\\AETERNA CRM', probe, on).keyFile).toBe(keyIn(pcFolder, unc))
    expect(dataPathsFor('\\\\Office-NAS\\Practice\\New\\AETERNA CRM', windows(), on).keyFile).toBe(keyIn(pcFolder, unc))
  })

  it('folds no case on a Mac, and names a share there by its real path', () => {
    const mac: RootProbe = {
      platform: 'darwin',
      isNetworkDrive: () => false,
      deviceOf: (path) => (path.startsWith('/Volumes/office-nas') ? 7 : 1),
      realPath: (path) => (path.startsWith('/Volumes/office-nas') ? path.replace('/Volumes/office-nas', '/Volumes/Office-NAS') : path)
    }
    expect(dataPathsFor('/Volumes/office-nas/AETERNA CRM', mac, on)).toMatchObject({
      kind: 'network',
      keyFile: keyIn(pcFolder, '/Volumes/Office-NAS/AETERNA CRM')
    })
    const local = '/Users/a/Library/Application Support/AETERNA CRM'
    expect(dataPathsFor(local, mac, on)).toMatchObject({ kind: 'local', keyFile: join(local, KEY_FILE) })
  })

  it('keeps the key in the root for a local root, and for every root with the switch off, asking no real path', () => {
    const { probe, asked } = mappedPc()
    expect(dataPathsFor('C:\\Data', probe, on)).toMatchObject({ kind: 'local', keyFile: join('C:\\Data', KEY_FILE) })
    for (const options of [undefined, {}, { pcFolder }, { networkFolders: false, pcFolder }]) {
      expect(dataPathsFor('Z:\\AETERNA CRM', probe, options)).toMatchObject({ kind: 'network', keyFile: join('Z:\\AETERNA CRM', KEY_FILE) })
      expect(dataPathsFor('\\\\office-nas\\practice', probe, options).keyFile).toBe(join('\\\\office-nas\\practice', KEY_FILE))
      expect(dataPathsFor('/data', undefined, options).keyFile).toBe(join('/data', KEY_FILE))
    }
    expect(asked).toEqual([])
  })

  it('stops when a network root with the switch on is given no PC folder', () => {
    expect(() => dataPathsFor('\\\\office-nas\\practice', windows(), { networkFolders: true })).toThrow(/no PC folder was given/)
    expect(() => dataPathsFor('\\\\office-nas\\practice', windows(), { networkFolders: true, pcFolder: '  ' })).toThrow(/no PC folder was given/)
  })

  /** A scratch folder on this PC, by its real path, with a root forced to `network` (AETERNA_ROOT_KIND, a run from source). */
  function forcedNetwork(): { scratch: string; options: DataPathsOptions } {
    const scratch = realpathSync.native(appDataWith())
    return { scratch, options: { networkFolders: true, env: { AETERNA_ROOT_KIND: 'network' }, packaged: false, pcFolder: join(scratch, 'pc') } }
  }
  const fold = (path: string): string => (process.platform === 'win32' ? path.toLowerCase() : path)

  it("follows links on this PC to the root's real path, with the host's own probe", () => {
    const { scratch, options } = forcedNetwork()
    const target = join(scratch, 'share', 'AETERNA CRM')
    mkdirSync(target, { recursive: true })
    const link = join(scratch, 'link')
    symlinkSync(join(scratch, 'share'), link, 'junction')
    const direct = dataPathsFor(target, undefined, options)
    expect(direct.kind).toBe('network')
    expect(direct.keyFile).toBe(keyIn(join(scratch, 'pc'), fold(target)))
    expect(dataPathsFor(join(link, 'AETERNA CRM'), undefined, options).keyFile).toBe(direct.keyFile)
    expect(dataPathsFor(join(link, 'AETERNA CRM', 'not yet made'), undefined, options).keyFile).toBe(
      keyIn(join(scratch, 'pc'), fold(join(target, 'not yet made')))
    )
  })

  it('leaves a key file already in a network root where it is and never reads it, so start-up asks for the recovery sheet', () => {
    const { scratch, options } = forcedNetwork()
    const root = join(scratch, 'share', 'AETERNA CRM')
    mkdirSync(root, { recursive: true })
    writeFileSync(join(root, DATABASE_FILE), 'the practice database')
    const stray = JSON.stringify({ version: 1, key: 'a'.repeat(64), createdAt: '2026-11-01T09:00:00.000Z' })
    writeFileSync(join(root, KEY_FILE), stray)

    const paths = dataPathsFor(root, undefined, options)
    ensureDataFolders(paths)
    expect(dirname(paths.keyFile)).toBe(join(scratch, 'pc', PC_KEYS_FOLDER))
    expect(existsSync(dirname(paths.keyFile))).toBe(true)
    let thrown: unknown = null
    try {
      loadOrCreateDatabaseKey({ keyFile: paths.keyFile, databaseFile: paths.database })
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeInstanceOf(KeyFileError)
    expect((thrown as KeyFileError).reason).toBe('missing')
    expect(existsSync(paths.keyFile)).toBe(false)
    expect(readFileSync(join(root, KEY_FILE), 'utf8')).toBe(stray)

    // With the switch off, the same root's own key file is the one read, as today.
    const today = dataPathsFor(root, undefined, { ...options, networkFolders: false })
    expect(today.keyFile).toBe(join(root, KEY_FILE))
    expect(loadOrCreateDatabaseKey({ keyFile: today.keyFile, databaseFile: today.database })).toEqual({ key: 'a'.repeat(64), created: false })
  })

  it("makes a new network folder's key in the PC folder, and none in the root", () => {
    const { scratch, options } = forcedNetwork()
    const root = join(scratch, 'share', 'AETERNA CRM')
    const paths = dataPathsFor(root, undefined, options)
    ensureDataFolders(paths)
    expect(loadOrCreateDatabaseKey({ keyFile: paths.keyFile, databaseFile: paths.database }).created).toBe(true)
    expect(readdirSync(join(scratch, 'pc', PC_KEYS_FOLDER))).toEqual([basename(paths.keyFile)])
    expect(existsSync(join(root, KEY_FILE))).toBe(false)
  })

  it("is the only module that joins the key file's name; the sync guard only reads a synced folder's, to judge it", () => {
    const ROOT = resolve(__dirname, '../../..')
    const sources = (dir: string): string[] =>
      readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
        const path = `${dir}/${e.name}`
        if (e.isDirectory()) return sources(path)
        return /\.tsx?$/.test(e.name) ? [path] : []
      })
    const naming = sources('src').filter((file) => /(?<![A-Z_])KEY_FILE\b/.test(readFileSync(join(ROOT, file), 'utf8')))
    expect(naming.sort()).toEqual(['src/main/app/paths.ts', 'src/main/startup/sync-guard.ts'])
  })
})

describe("a network folder's logs and crash reports stay on this PC, with the networkFolders switch (P6.5a)", () => {
  const pcFolder = join('/pc', 'AETERNA CRM')
  const share = '\\\\office-nas\\practice\\AETERNA CRM'

  it("keeps a network root's logs and crash reports in the PC folder, and the practice's data in the root", () => {
    const paths = dataPathsFor(share, windows(), { networkFolders: true, pcFolder })
    expect(paths).toMatchObject({
      kind: 'network',
      database: join(share, DATABASE_FILE),
      documents: join(share, 'documents'),
      held: join(share, 'documents', '.held'),
      backups: join(share, 'backups'),
      logs: join(pcFolder, 'logs'),
      startupLog: join(pcFolder, 'logs', 'startup.log'),
      appLog: join(pcFolder, 'logs', 'app.log')
    })
    expect(crashFolderFor(paths)).toBe(join(pcFolder, 'crash-reports'))
  })

  it('keeps them in the root for a local root, and for every root with the switch off, as before', () => {
    const local = dataPathsFor('C:\\Data', windows(), { networkFolders: true, pcFolder })
    expect(local).toMatchObject({ kind: 'local', logs: join('C:\\Data', 'logs'), startupLog: join('C:\\Data', 'logs', 'startup.log'), appLog: join('C:\\Data', 'logs', 'app.log') })
    expect(crashFolderFor(local)).toBe(join('C:\\Data', 'crash-reports'))
    for (const options of [undefined, {}, { pcFolder }, { networkFolders: false, pcFolder }]) {
      const paths = dataPathsFor(share, windows(), options)
      expect(paths).toMatchObject({ kind: 'network', logs: join(share, 'logs'), startupLog: join(share, 'logs', 'startup.log'), appLog: join(share, 'logs', 'app.log') })
      expect(crashFolderFor(paths)).toBe(join(share, 'crash-reports'))
    }
  })

  it("makes the PC folder's logs folder, and none in a network root", () => {
    const scratch = realpathSync.native(appDataWith())
    const root = join(scratch, 'share', 'AETERNA CRM')
    const paths = dataPathsFor(root, undefined, { networkFolders: true, env: { AETERNA_ROOT_KIND: 'network' }, packaged: false, pcFolder: join(scratch, 'pc') })
    ensureDataFolders(paths)
    expect(readdirSync(root).sort()).toEqual(['backups', 'documents'])
    expect(readdirSync(join(scratch, 'pc')).sort()).toEqual([PC_KEYS_FOLDER, 'logs'])
  })
})

describe("this PC's folder in the data paths (P11.10)", () => {
  const pcFolder = join('/pc', 'AETERNA CRM')
  const share = '\\\\office-nas\\practice\\AETERNA CRM'

  it('is the folder the paths were built with, for a local root and a network one, with the switch on or off', () => {
    for (const networkFolders of [true, false, undefined]) {
      expect(dataPathsFor('C:\\Data', windows(), { networkFolders, pcFolder }).pcFolder).toBe(pcFolder)
      expect(dataPathsFor(share, windows(), { networkFolders, pcFolder }).pcFolder).toBe(pcFolder)
      expect(dataPathsFor('/data', undefined, { networkFolders, pcFolder }).pcFolder).toBe(pcFolder)
    }
  })

  it('is absent when none was given, or a blank one', () => {
    for (const options of [undefined, {}, { networkFolders: false }, { pcFolder: '' }, { pcFolder: '   ' }]) {
      const paths = dataPathsFor('/data', undefined, options)
      expect(paths.pcFolder).toBeUndefined()
      expect('pcFolder' in paths).toBe(false)
    }
  })

  it('changes nothing else about the paths', () => {
    const { pcFolder: named, ...rest } = dataPathsFor('/data', undefined, { pcFolder })
    expect(named).toBe(pcFolder)
    expect(rest).toStrictEqual(dataPathsFor('/data'))
    const { pcFolder: onShare, ...shared } = dataPathsFor(share, windows(), { networkFolders: true, pcFolder })
    expect(onShare).toBe(pcFolder)
    expect(shared).toMatchObject({ kind: 'network', database: join(share, DATABASE_FILE), logs: join(pcFolder, 'logs') })
    expect(Object.keys(shared).sort()).toEqual(Object.keys(dataPathsFor('/data')).sort())
  })
})
