import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hostSyncProbe, oneDriveRegistryRoots, parseDropboxInfo, syncFolderOf, type SyncFolderCheck, type SyncProbe } from '@main/app/sync-folders'

interface FakePc {
  platform?: NodeJS.Platform
  home?: string
  env?: Record<string, string>
  /** Folders and files that are there; their parent folders are there too. */
  existing?: string[]
  /** A link (junction or symbolic link) and the folder it points at. */
  links?: Record<string, string>
  /** Files and their text. */
  files?: Record<string, string>
  /** What the registry reader returns. */
  registry?: string[]
}

type ProbeFunction = 'realPath' | 'readText' | 'registryRoots'

/** A PC on paper: no disk is touched, and every call to the probe's functions is counted. */
function fakePc(pc: FakePc = {}): SyncProbe & { calls: Record<ProbeFunction, number> } {
  const platform = pc.platform ?? 'win32'
  const p = platform === 'win32' ? win32 : posix
  const fold = (s: string): string => (platform === 'linux' ? s : s.toLowerCase())
  const within = (q: string, base: string): boolean => {
    const a = fold(p.normalize(q))
    const b = fold(p.normalize(base)).replace(/[\\/]+$/, '')
    return a === b || a.startsWith(b + p.sep)
  }
  const links = pc.links ?? {}
  const files = pc.files ?? {}
  const existing = [...(pc.existing ?? []), ...Object.keys(files)]
  const follow = (q: string): string => {
    let at = p.normalize(q)
    for (let hop = 0; hop < 10; hop++) {
      const link = Object.keys(links).find((l) => within(at, l))
      if (!link) break
      at = p.join(links[link], at.slice(p.normalize(link).length))
    }
    return at
  }
  const calls: Record<ProbeFunction, number> = { realPath: 0, readText: 0, registryRoots: 0 }
  return {
    platform,
    home: pc.home ?? (platform === 'win32' ? 'C:\\Users\\a' : platform === 'darwin' ? '/Users/a' : '/home/a'),
    env: pc.env ?? {},
    calls,
    realPath: (q) => {
      calls.realPath++
      const real = follow(q)
      return existing.some((e) => within(e, real)) ? real : null
    },
    readText: (q) => {
      calls.readText++
      const key = Object.keys(files).find((f) => fold(p.normalize(f)) === fold(p.normalize(q)))
      return key === undefined ? null : files[key]
    },
    registryRoots: () => {
      calls.registryRoots++
      return pc.registry ?? []
    }
  }
}

function program(check: SyncFolderCheck): string | null {
  return check.recognised ? check.program : null
}

/** A Windows PC with OneDrive (personal and the firm's), Dropbox, iCloud for Windows and Google Drive on G:. */
const WIN_ENV = {
  OneDrive: 'C:\\Users\\a\\OneDrive - Firm',
  OneDriveCommercial: 'C:\\Users\\a\\OneDrive - Firm',
  OneDriveConsumer: 'E:\\Personal OneDrive',
  APPDATA: 'C:\\Users\\a\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local'
}
const DROPBOX_INFO = JSON.stringify({
  personal: { path: 'D:\\Sync\\Dropbox', host: 1, is_team: false },
  business: { path: 'D:\\Sync\\Dropbox (Firm Ltd)', host: 2, is_team: true }
})
const SHAREPOINT = 'C:\\Users\\a\\Firm Ltd\\Clients - Documents'

function windowsPc(extra: FakePc = {}): ReturnType<typeof fakePc> {
  return fakePc({
    platform: 'win32',
    env: WIN_ENV,
    existing: [
      'C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM\\aeterna.db',
      'C:\\Users\\a\\OneDrive - Firm\\Practice',
      'C:\\Users\\a\\OneDrive\\Practice',
      'E:\\Personal OneDrive\\Practice',
      `${SHAREPOINT}\\Practice`,
      'C:\\Users\\a\\iCloudDrive\\Practice',
      'C:\\Users\\a\\Dropbox\\Practice',
      'C:\\Users\\a\\My Drive\\Practice',
      'D:\\Sync\\Dropbox\\Practice',
      'D:\\Sync\\Dropbox (Firm Ltd)\\Practice',
      'D:\\Data\\x',
      'G:\\My Drive\\Practice',
      'G:\\Shared drives\\Firm\\Practice'
    ],
    files: { 'C:\\Users\\a\\AppData\\Local\\Dropbox\\info.json': DROPBOX_INFO },
    registry: [SHAREPOINT, 'C:\\Users\\a\\OneDrive - Firm'],
    ...extra
  })
}

const MAC_EXISTING = [
  '/Users/a/Library/Application Support/AETERNA CRM/aeterna.db',
  '/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Practice',
  '/Users/a/Library/CloudStorage/OneDrive-Firm/Practice',
  '/Users/a/Library/CloudStorage/Dropbox/Practice',
  '/Users/a/Library/CloudStorage/GoogleDrive-a@firm.example/My Drive/Practice',
  '/Users/a/Library/CloudStorage/Box-Box/Practice',
  '/Users/a/Desktop/Practice',
  '/Users/a/Documents/Practice'
]
function macPc(extra: FakePc = {}): ReturnType<typeof fakePc> {
  return fakePc({ platform: 'darwin', existing: MAC_EXISTING, ...extra })
}

describe('a folder a sync program keeps, on Windows', () => {
  it('names OneDrive for a "OneDrive - <name>" folder under the home folder', () => {
    const check = syncFolderOf('C:\\Users\\a\\OneDrive - Firm\\x', fakePc({ existing: ['C:\\Users\\a\\OneDrive - Firm\\x'] }))
    expect(check).toEqual({ recognised: true, program: 'OneDrive', root: 'C:\\Users\\a\\OneDrive - Firm', realPath: 'C:\\Users\\a\\OneDrive - Firm\\x', by: 'name' })
    expect(program(syncFolderOf('C:\\Users\\a\\OneDrive\\x', fakePc()))).toBe('OneDrive')
  })

  it('names OneDrive for a path under each of its environment roots, wherever they are', () => {
    for (const name of ['OneDrive', 'OneDriveCommercial', 'OneDriveConsumer']) {
      const pc = fakePc({ env: { [name]: 'F:\\Cloud\\Firm Files' }, existing: ['F:\\Cloud\\Firm Files\\Practice'] })
      const check = syncFolderOf('F:\\Cloud\\Firm Files\\Practice\\AETERNA CRM', pc)
      expect(check, name).toMatchObject({ recognised: true, program: 'OneDrive', root: 'F:\\Cloud\\Firm Files', by: 'reported' })
    }
    expect(program(syncFolderOf('E:\\Personal OneDrive\\Practice', windowsPc()))).toBe('OneDrive')
  })

  it('names OneDrive for a SharePoint library the registry reader returns, with the deep check only', () => {
    const pc = windowsPc()
    expect(syncFolderOf(`${SHAREPOINT}\\Practice`, pc, { deep: true })).toMatchObject({ recognised: true, program: 'OneDrive', root: SHAREPOINT, by: 'reported' })
    expect(pc.calls.registryRoots).toBe(1)
  })

  it('reads the registry only when asked for the deep check', () => {
    const pc = windowsPc()
    expect(program(syncFolderOf(`${SHAREPOINT}\\Practice`, pc))).toBeNull()
    expect(program(syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', pc))).toBeNull()
    expect(program(syncFolderOf('C:\\Users\\a\\OneDrive - Firm\\x', pc))).toBe('OneDrive')
    expect(pc.calls.registryRoots).toBe(0)
    syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', pc, { deep: true })
    expect(pc.calls.registryRoots).toBe(1)
    const mac = macPc()
    syncFolderOf('/Users/a/Library/Application Support/AETERNA CRM', mac, { deep: true })
    expect(mac.calls.registryRoots).toBe(0)
  })

  it('names iCloud Drive for iCloudDrive under the home folder', () => {
    expect(syncFolderOf('C:\\Users\\a\\iCloudDrive\\x', windowsPc())).toMatchObject({ recognised: true, program: 'iCloud Drive', root: 'C:\\Users\\a\\iCloudDrive', by: 'name' })
  })

  it("names Dropbox for a root in Dropbox's info.json, and for Dropbox under the home folder", () => {
    const pc = windowsPc()
    expect(syncFolderOf('D:\\Sync\\Dropbox (Firm Ltd)\\Practice', pc)).toMatchObject({ recognised: true, program: 'Dropbox', root: 'D:\\Sync\\Dropbox (Firm Ltd)', by: 'reported' })
    expect(syncFolderOf('D:\\Sync\\Dropbox\\x', pc)).toMatchObject({ program: 'Dropbox', by: 'reported' })
    expect(syncFolderOf('C:\\Users\\a\\Dropbox\\x', pc)).toMatchObject({ program: 'Dropbox', root: 'C:\\Users\\a\\Dropbox', by: 'name' })
    // Without APPDATA and LOCALAPPDATA, the standard places under the home folder.
    const bare = fakePc({ files: { 'C:\\Users\\a\\AppData\\Roaming\\Dropbox\\info.json': DROPBOX_INFO } })
    expect(program(syncFolderOf('D:\\Sync\\Dropbox\\x', bare))).toBe('Dropbox')
  })

  it('names Google Drive for G:\\My Drive when the probe finds it, and for My Drive under the home folder', () => {
    expect(syncFolderOf('G:\\My Drive\\x', windowsPc())).toMatchObject({ recognised: true, program: 'Google Drive', root: 'G:\\My Drive', by: 'name' })
    expect(program(syncFolderOf('G:\\Shared drives\\Firm\\Practice', windowsPc()))).toBe('Google Drive')
    expect(program(syncFolderOf('C:\\Users\\a\\My Drive\\x', windowsPc()))).toBe('Google Drive')
    // A drive that doesn't hold My Drive is not Google Drive's.
    expect(program(syncFolderOf('H:\\My Drive\\x', fakePc({ existing: ['H:\\Other\\x'] })))).toBeNull()
  })

  it('returns nothing for the standard data folder, another drive, and a home folder whose name contains OneDrive', () => {
    const pc = windowsPc()
    expect(syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', pc)).toEqual({ recognised: false, error: null })
    expect(syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', pc, { deep: true })).toEqual({ recognised: false, error: null })
    expect(syncFolderOf('D:\\Data\\x', pc, { deep: true })).toEqual({ recognised: false, error: null })
    const fan = fakePc({
      home: 'C:\\Users\\OneDriveFan',
      env: { OneDrive: 'C:\\Users\\OneDriveFan\\OneDrive' },
      existing: ['C:\\Users\\OneDriveFan\\AppData\\Roaming\\AETERNA CRM', 'C:\\Users\\OneDriveFan\\OneDrive']
    })
    expect(syncFolderOf('C:\\Users\\OneDriveFan\\AppData\\Roaming\\AETERNA CRM', fan, { deep: true })).toEqual({ recognised: false, error: null })
    // A name that only starts like a sync folder's, or a root's, is not one.
    const near = fakePc({ env: { OneDrive: 'C:\\Users\\a\\OneDrive' }, existing: ['C:\\Users\\a\\OneDriveBackup\\x', 'C:\\Users\\a\\Dropbox Old\\x'] })
    expect(syncFolderOf('C:\\Users\\a\\OneDriveBackup\\x', near)).toEqual({ recognised: false, error: null })
    expect(syncFolderOf('C:\\Users\\a\\Dropbox Old\\x', near)).toEqual({ recognised: false, error: null })
  })

  it('returns nothing for a network path, without asking the PC anything', () => {
    for (const path of ['\\\\office-nas\\practice\\AETERNA CRM', '//office-nas/practice/AETERNA CRM', '\\\\?\\UNC\\office-nas\\practice\\AETERNA CRM']) {
      const pc = windowsPc()
      expect(syncFolderOf(path, pc, { deep: true }), path).toEqual({ recognised: false, error: null })
      expect(pc.calls, path).toEqual({ realPath: 0, readText: 0, registryRoots: 0 })
    }
    // A link that leads to a share is judged by where it leads: a share is no sync folder.
    const linked = windowsPc({ links: { 'D:\\Practice': '\\\\?\\UNC\\office-nas\\practice' }, existing: ['\\\\?\\UNC\\office-nas\\practice\\x'] })
    expect(syncFolderOf('D:\\Practice', linked)).toEqual({ recognised: false, error: null })
  })

  it('ignores case', () => {
    expect(program(syncFolderOf('c:\\USERS\\A\\onedrive - FIRM\\X', windowsPc()))).toBe('OneDrive')
    expect(program(syncFolderOf('c:\\users\\a\\ICLOUDDRIVE\\x', windowsPc()))).toBe('iCloud Drive')
    expect(program(syncFolderOf('g:\\my drive\\x', windowsPc()))).toBe('Google Drive')
    expect(program(syncFolderOf('d:\\sync\\DROPBOX (firm ltd)\\x', windowsPc()))).toBe('Dropbox')
    expect(program(syncFolderOf('\\\\?\\C:\\Users\\a\\OneDrive - Firm\\x', windowsPc()))).toBe('OneDrive')
  })
})

describe('a folder a sync program keeps, on a Mac', () => {
  it('names iCloud Drive for Mobile Documents, the Desktop and the Documents folder', () => {
    expect(syncFolderOf('/Users/a/Library/Mobile Documents/x', macPc())).toMatchObject({ recognised: true, program: 'iCloud Drive', root: '/Users/a/Library/Mobile Documents', by: 'name' })
    expect(syncFolderOf('/Users/a/Desktop/x', macPc())).toMatchObject({ program: 'iCloud Drive', root: '/Users/a/Desktop' })
    expect(syncFolderOf('/Users/a/Documents/x', macPc())).toMatchObject({ program: 'iCloud Drive', root: '/Users/a/Documents' })
  })

  it('names the program of a CloudStorage folder', () => {
    expect(syncFolderOf('/Users/a/Library/CloudStorage/OneDrive-Firm/x', macPc())).toMatchObject({ recognised: true, program: 'OneDrive', root: '/Users/a/Library/CloudStorage/OneDrive-Firm', by: 'name' })
    expect(program(syncFolderOf('/Users/a/Library/CloudStorage/Dropbox/x', macPc()))).toBe('Dropbox')
    expect(program(syncFolderOf('/Users/a/Library/CloudStorage/GoogleDrive-a@firm.example/My Drive/x', macPc()))).toBe('Google Drive')
    expect(program(syncFolderOf('/Users/a/Library/CloudStorage/Box-Box/x', macPc()))).toBe('Box')
  })

  it("names Dropbox for a root in ~/.dropbox/info.json", () => {
    const pc = macPc({ files: { '/Users/a/.dropbox/info.json': JSON.stringify({ personal: { path: '/Volumes/Work/Dropbox' } }) } })
    expect(syncFolderOf('/Volumes/Work/Dropbox/Practice', pc)).toMatchObject({ recognised: true, program: 'Dropbox', by: 'reported' })
  })

  it('returns nothing for the standard data folder', () => {
    expect(syncFolderOf('/Users/a/Library/Application Support/AETERNA CRM', macPc(), { deep: true })).toEqual({ recognised: false, error: null })
    expect(program(syncFolderOf('/Users/a/Library/CloudStorage', macPc()))).toBeNull()
  })

  it('ignores case', () => {
    expect(program(syncFolderOf('/users/A/library/MOBILE DOCUMENTS/x', macPc()))).toBe('iCloud Drive')
    expect(program(syncFolderOf('/Users/a/library/cloudstorage/onedrive-firm/x', macPc()))).toBe('OneDrive')
    expect(program(syncFolderOf('/Users/a/desktop/x', macPc()))).toBe('iCloud Drive')
  })
})

describe('real paths', () => {
  const winTargets: [string, string][] = [
    ['C:\\Users\\a\\OneDrive - Firm\\Practice', 'OneDrive'],
    ['E:\\Personal OneDrive\\Practice', 'OneDrive'],
    [`${SHAREPOINT}\\Practice`, 'OneDrive'],
    ['C:\\Users\\a\\iCloudDrive\\Practice', 'iCloud Drive'],
    ['D:\\Sync\\Dropbox (Firm Ltd)\\Practice', 'Dropbox'],
    ['C:\\Users\\a\\Dropbox\\Practice', 'Dropbox'],
    ['G:\\My Drive\\Practice', 'Google Drive'],
    ['C:\\Users\\a\\My Drive\\Practice', 'Google Drive']
  ]

  it('names the program for a link into any of them on Windows, the data folder itself or a folder above it', () => {
    for (const [target, name] of winTargets) {
      const itself = windowsPc({ links: { 'C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM': target } })
      expect(syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', itself, { deep: true }), target).toMatchObject({ recognised: true, program: name, realPath: target })
      const above = windowsPc({ links: { 'C:\\Users\\a\\AppData': target } })
      expect(program(syncFolderOf('C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM', above, { deep: true })), target).toBe(name)
    }
  })

  it('names the program for a link into any of them on a Mac', () => {
    for (const [target, name] of [
      ['/Users/a/Library/Mobile Documents/com~apple~CloudDocs/Practice', 'iCloud Drive'],
      ['/Users/a/Library/CloudStorage/OneDrive-Firm/Practice', 'OneDrive'],
      ['/Users/a/Library/CloudStorage/Box-Box/Practice', 'Box'],
      ['/Users/a/Desktop/Practice', 'iCloud Drive'],
      ['/Users/a/Documents/Practice', 'iCloud Drive']
    ]) {
      const pc = macPc({ links: { '/Users/a/Library/Application Support/AETERNA CRM': target } })
      expect(program(syncFolderOf('/Users/a/Library/Application Support/AETERNA CRM', pc)), target).toBe(name)
    }
  })

  it('judges a path whose last two parts do not exist yet', () => {
    expect(syncFolderOf('C:\\Users\\a\\OneDrive - Firm\\New\\AETERNA CRM', windowsPc())).toMatchObject({
      recognised: true,
      program: 'OneDrive',
      realPath: 'C:\\Users\\a\\OneDrive - Firm\\New\\AETERNA CRM'
    })
    const linked = windowsPc({ links: { 'D:\\Practice': 'G:\\My Drive\\Practice' } })
    expect(syncFolderOf('D:\\Practice\\New\\AETERNA CRM', linked)).toMatchObject({ program: 'Google Drive', realPath: 'G:\\My Drive\\Practice\\New\\AETERNA CRM' })
    expect(program(syncFolderOf('/Users/a/Library/Mobile Documents/New/AETERNA CRM', fakePc({ platform: 'darwin', existing: ['/Users/a/Library'] })))).toBe('iCloud Drive')
    expect(program(syncFolderOf('D:\\Data\\New\\AETERNA CRM', windowsPc()))).toBeNull()
  })

  it('judges a sync root that is itself reached through a link', () => {
    const pc = fakePc({ env: { OneDrive: 'C:\\Users\\a\\OneDrive' }, links: { 'C:\\Users\\a\\OneDrive': 'F:\\Moved OneDrive' }, existing: ['F:\\Moved OneDrive\\Practice'] })
    expect(syncFolderOf('F:\\Moved OneDrive\\Practice', pc)).toMatchObject({ recognised: true, program: 'OneDrive', root: 'C:\\Users\\a\\OneDrive' })
  })

  it('keeps case on Linux', () => {
    expect(program(syncFolderOf('/home/a/Dropbox/x', fakePc({ platform: 'linux' })))).toBe('Dropbox')
    expect(program(syncFolderOf('/home/a/dropbox/x', fakePc({ platform: 'linux' })))).toBeNull()
    expect(program(syncFolderOf('/home/a/Desktop/x', fakePc({ platform: 'linux' })))).toBeNull()
  })
})

describe('a fault in the probe', () => {
  const fault = new Error('the disk did not answer')
  const paths: [NodeJS.Platform, string][] = [
    ['win32', 'C:\\Users\\a\\OneDrive - Firm\\x'],
    ['win32', `${SHAREPOINT}\\Practice`],
    ['win32', 'D:\\Sync\\Dropbox\\x'],
    ['win32', 'G:\\My Drive\\x'],
    ['win32', 'C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM'],
    ['darwin', '/Users/a/Library/Mobile Documents/x']
  ]

  it('gives "not recognised" with the error, never a throw, whichever function fails', () => {
    for (const [platform, path] of paths) {
      for (const name of ['realPath', 'readText', 'registryRoots'] as const) {
        if (name === 'registryRoots' && platform !== 'win32') continue
        const pc = platform === 'win32' ? windowsPc() : macPc()
        pc[name] = () => {
          throw fault
        }
        expect(syncFolderOf(path, pc, { deep: true }), `${path} with ${name} failing`).toEqual({ recognised: false, error: fault })
      }
    }
  })

  it('wraps something thrown that is not an Error', () => {
    const pc = windowsPc()
    pc.readText = () => {
      throw 'busy'
    }
    const check = syncFolderOf('C:\\Users\\a\\OneDrive - Firm\\x', pc)
    expect(check.recognised).toBe(false)
    expect(!check.recognised && check.error?.message).toBe('busy')
  })
})

describe("Dropbox's info.json", () => {
  it('gives the path of each account', () => {
    expect(parseDropboxInfo(DROPBOX_INFO)).toEqual(['D:\\Sync\\Dropbox', 'D:\\Sync\\Dropbox (Firm Ltd)'])
  })

  it('gives nothing for text it cannot read', () => {
    expect(parseDropboxInfo('{ not json')).toEqual([])
    expect(parseDropboxInfo('null')).toEqual([])
    expect(parseDropboxInfo(JSON.stringify({ personal: null, business: { path: 3 }, other: 'x' }))).toEqual([])
  })
})

describe("OneDrive's registered sync roots", () => {
  const MOUNT_POINTS = [
    'HKEY_CURRENT_USER\\Software\\SyncEngines\\Providers\\OneDrive\\a1b2c3+d4e5',
    `    MountPoint    REG_SZ    ${SHAREPOINT}`,
    '',
    'HKEY_CURRENT_USER\\Software\\SyncEngines\\Providers\\OneDrive\\Personal',
    '    MountPoint    REG_EXPAND_SZ    %USERPROFILE%\\OneDrive',
    '',
    'End of search: 2 match(es) found.'
  ].join('\r\n')

  it('reads each MountPoint and UserFolder, expanding variables', () => {
    const asked: string[][] = []
    const roots = oneDriveRegistryRoots(
      (args) => {
        asked.push(args)
        return args[1].endsWith('Providers\\OneDrive') ? MOUNT_POINTS : '    UserFolder    REG_SZ    C:\\Users\\a\\OneDrive - Firm\r\n'
      },
      { USERPROFILE: 'C:\\Users\\a' }
    )
    expect(roots).toEqual([SHAREPOINT, 'C:\\Users\\a\\OneDrive', 'C:\\Users\\a\\OneDrive - Firm'])
    expect(asked).toEqual([
      ['query', 'HKCU\\Software\\SyncEngines\\Providers\\OneDrive', '/s', '/v', 'MountPoint'],
      ['query', 'HKCU\\Software\\Microsoft\\OneDrive\\Accounts', '/s', '/v', 'UserFolder']
    ])
  })

  it('gives none when the keys are not there, and throws any other failure for the caller to report', () => {
    const missing = Object.assign(new Error('ERROR: The system was unable to find the specified registry key or value.'), { status: 1 })
    expect(
      oneDriveRegistryRoots(() => {
        throw missing
      })
    ).toEqual([])
    const timeout = Object.assign(new Error('spawnSync reg.exe ETIMEDOUT'), { code: 'ETIMEDOUT' })
    expect(() =>
      oneDriveRegistryRoots(() => {
        throw timeout
      })
    ).toThrow('ETIMEDOUT')
  })
})

describe('this PC as the recogniser sees it', () => {
  const scratches: string[] = []
  afterEach(() => {
    for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('answers null for a path or file that is not there, and resolves real links', () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-sync-')))
    scratches.push(dir)
    const home = join(dir, 'home')
    mkdirSync(join(home, 'Dropbox', 'Practice'), { recursive: true })
    writeFileSync(join(home, 'note.txt'), 'hello')
    symlinkSync(join(home, 'Dropbox', 'Practice'), join(dir, 'link'), 'dir')

    const host = hostSyncProbe()
    expect(host.realPath(join(dir, 'missing', 'x'))).toBeNull()
    expect(host.realPath(join(dir, 'link'))).toBe(join(home, 'Dropbox', 'Practice'))
    expect(host.readText(join(home, 'note.txt'))).toBe('hello')
    expect(host.readText(join(home, 'missing.txt'))).toBeNull()
    expect(host.readText(join(home, 'note.txt', 'below'))).toBeNull()

    const probe: SyncProbe = { ...host, platform: process.platform, home, env: {}, registryRoots: () => [] }
    expect(syncFolderOf(join(dir, 'link', 'New', 'AETERNA CRM'), probe)).toEqual({
      recognised: true,
      program: 'Dropbox',
      root: join(home, 'Dropbox'),
      realPath: join(home, 'Dropbox', 'Practice', 'New', 'AETERNA CRM'),
      by: 'name'
    })
    expect(syncFolderOf(join(dir, 'elsewhere', 'AETERNA CRM'), probe)).toEqual({ recognised: false, error: null })
  })
})
