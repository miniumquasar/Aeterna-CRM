import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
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
