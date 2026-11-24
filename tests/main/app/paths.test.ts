import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DATA_LOCATION_FILE,
  dataLocationFile,
  dataPathsFor,
  dataRootKind,
  isUncPath,
  parseDataLocation,
  readDataLocation,
  resolveDataRoot,
  ROOT_KIND_IGNORED_WARNING,
  type RootKindOptions,
  type RootProbe
} from '@main/app/paths'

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

  /** A Mac probe that records every path it is asked about. */
  function mac(deviceOf: ((path: string) => number | null) | undefined = (path) => devices[path] ?? null): { probe: RootProbe; asked: string[] } {
    const asked: string[] = []
    const probe: RootProbe = {
      platform: 'darwin',
      isNetworkDrive: () => {
        throw new Error('a Mac has no drive letters')
      },
      deviceOf:
        deviceOf &&
        ((path) => {
          asked.push(path)
          return deviceOf(path)
        })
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
    expect(dataRootKind('/Users/a/Library/Application Support/AETERNA CRM', mac(undefined).probe, on)).toBe('network')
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
