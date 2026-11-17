/**
 * Which copies count as installed (pass 203, F1). Electron sets
 * app.isPackaged from the program file's name, so an installed copy renamed
 * electron.exe reads false; where it loads from, resources/app.asar (the
 * onlyLoadAppFromAsar fuse), still says it is installed. Such a copy must
 * not trust the development signing key or keep its licence copies inside
 * an AETERNA_DATA_DIR folder. A run from source (the smoke run's
 * `electron .`) loads the project folder and still does both.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { installedCopy } from '@main/app/runtime'
import { isolatedRun, trustedKeysFor } from '@main/licence/boot'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '@main/licence/dev-key'

const ROOT = resolve(__dirname, '../../..')

/** Electron's app as installedCopy reads it. */
const copy = (isPackaged: boolean, appPath: string) => ({ isPackaged, getAppPath: () => appPath })

const WINDOWS_INSTALL = 'C:\\Users\\a\\AppData\\Local\\Programs\\aeterna-crm\\resources\\app.asar'
const MAC_INSTALL = '/Applications/AETERNA CRM.app/Contents/Resources/app.asar'
const PUBLISHED = { 0: 'a-real-public-key' }

describe('an installed copy', () => {
  it('is one Electron calls packaged, wherever it loads from', () => {
    expect(installedCopy(copy(true, WINDOWS_INSTALL))).toBe(true)
    expect(installedCopy(copy(true, ROOT))).toBe(true)
  })

  it('still counts as installed with its program file renamed electron.exe, because it loads from app.asar', () => {
    expect(installedCopy(copy(false, WINDOWS_INSTALL))).toBe(true)
    expect(installedCopy(copy(false, MAC_INSTALL))).toBe(true)
  })

  it('reads app.asar in any case, with either separator, ignoring a trailing separator', () => {
    for (const path of [
      'C:\\Users\\a\\AppData\\Local\\Programs\\aeterna-crm\\resources\\APP.ASAR',
      'C:/Users/a/AppData/Local/Programs/aeterna-crm/resources/app.asar',
      `${WINDOWS_INSTALL}\\`,
      `${MAC_INSTALL}/`,
      '/opt/AETERNA CRM/resources/App.Asar'
    ]) {
      expect(installedCopy(copy(false, path)), path).toBe(true)
    }
  })

  it('trusts no development key and keeps its licence copies in the real places, even with AETERNA_DATA_DIR set', () => {
    for (const path of [WINDOWS_INSTALL, MAC_INSTALL]) {
      const packaged = installedCopy(copy(false, path))
      expect(trustedKeysFor(packaged, PUBLISHED), path).toEqual(PUBLISHED)
      expect(trustedKeysFor(packaged, PUBLISHED)[DEVELOPMENT_KEY_ID], path).toBeUndefined()
      expect(isolatedRun({ packaged, dataDirOverridden: true }), path).toBe(false)
    }
  })
})

describe('a run from source', () => {
  it('is a copy whose app path is a folder, not app.asar', () => {
    for (const path of [
      ROOT,
      `${ROOT}/`,
      'C:\\src\\aeterna-crm',
      '/home/pat/aeterna-crm',
      '/opt/AETERNA CRM/resources/app.asar.unpacked',
      '/opt/AETERNA CRM/resources/app',
      '/home/pat/not-app.asar',
      ''
    ]) {
      expect(installedCopy(copy(false, path)), path).toBe(false)
    }
  })

  it('still trusts the development key and keeps its licence copies inside AETERNA_DATA_DIR (the smoke run)', () => {
    const packaged = installedCopy(copy(false, ROOT))
    expect(trustedKeysFor(packaged, PUBLISHED)).toEqual({ ...PUBLISHED, [DEVELOPMENT_KEY_ID]: DEVELOPMENT_PUBLIC_KEY })
    expect(isolatedRun({ packaged, dataDirOverridden: true })).toBe(true)
    expect(isolatedRun({ packaged, dataDirOverridden: false })).toBe(false)
  })
})

describe('the licence at start-up', () => {
  it('decides installed or from source by installedCopy, not app.isPackaged', () => {
    const startup = readFileSync(resolve(ROOT, 'src/main/licence/startup.ts'), 'utf8')
    expect(startup).toContain('packaged: installedCopy(app),')
    expect(startup).not.toContain('app.isPackaged')
  })
})

/** The one file that reads Electron's flag: installedCopy, which every other place asks. */
const RUNTIME = 'src/main/app/runtime.ts'

/** Every .ts and .tsx file under src/, relative to the repository root with forward slashes. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [relative(ROOT, path).split(sep).join('/')] : []
  })
}

describe('reading app.isPackaged', () => {
  it('happens only in src/main/app/runtime.ts; everything else asks installedCopy(app)', () => {
    const texts = new Map(sourceFiles(resolve(ROOT, 'src')).map((file) => [file, readFileSync(resolve(ROOT, file), 'utf8')]))
    const naming = [...texts].filter(([, text]) => text.includes('app.isPackaged')).map(([file]) => file)
    expect(naming, 'the scan should find the one read, in runtime.ts').toContain(RUNTIME)

    const others = naming.filter((file) => file !== RUNTIME)
    expect(others, `only ${RUNTIME} may read app.isPackaged (comments included); use installedCopy(app) and say "an installed copy (installedCopy)"`).toEqual([])
  })
})
