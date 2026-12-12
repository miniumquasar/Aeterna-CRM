/**
 * Remove AETERNA from this Mac (block 9I, P9.73m): the plan of what is
 * deleted and the deletion, against a stand-in file system, so nothing on
 * this machine is touched. Made-up paths only. On win32 (and any platform but
 * darwin) the plan is 'unavailable' and nothing is looked at: Windows keeps
 * its uninstaller's 'Also remove my data'.
 */
import { describe, expect, it, vi } from 'vitest'
import { KEYCHAIN_ITEM, hmrcDeviceIdFile, licenceOutsideCopy, removalPlan, removeThisMac, type RemovalFs, type RemovalInput } from '../../../src/main/app/remove-data'

const HOME = '/Users/made-up'
const SUPPORT = `${HOME}/Library/Application Support`
const ROOT = `${SUPPORT}/AETERNA CRM`

/** A stand-in file system: a set of paths, folders being those with something under them or named as folders. */
function standIn(files: string[], folders: string[] = []): RemovalFs & { removed: string[]; failOn?: string } {
  const all = new Set<string>([...files, ...folders])
  for (const f of [...all]) {
    let p = f
    while (p.lastIndexOf('/') > 0) {
      p = p.slice(0, p.lastIndexOf('/'))
      all.add(p)
    }
  }
  const fs = {
    removed: [] as string[],
    failOn: undefined as string | undefined,
    exists: (path: string) => all.has(path),
    isDirectory: (path: string) => folders.includes(path) || [...all].some((x) => x.startsWith(`${path}/`)),
    list: (path: string) => [...new Set([...all].filter((x) => x.startsWith(`${path}/`)).map((x) => x.slice(path.length + 1).split('/')[0]))],
    remove: async (path: string) => {
      if (path === fs.failOn) throw new Error('Operation not permitted')
      fs.removed.push(path)
      for (const x of [...all]) if (x === path || x.startsWith(`${path}/`)) all.delete(x)
    }
  }
  return fs
}

function input(over: Partial<RemovalInput> = {}): RemovalInput {
  return {
    platform: 'darwin',
    home: HOME,
    dataRoot: ROOT,
    dataKind: 'local',
    logs: `${ROOT}/logs`,
    userData: ROOT,
    backups: [`${ROOT}/backups`],
    lease: 'own',
    ...over
  }
}

const MADE = [`${ROOT}/aeterna.db`, `${ROOT}/database-key.json`, `${ROOT}/documents/CL0001/a.pdf`, `${ROOT}/backups/2026-12-01.aeb`, `${ROOT}/logs/app.log`, `${ROOT}/Cookies`, licenceOutsideCopy(HOME), hmrcDeviceIdFile(HOME)]

describe('removalPlan', () => {
  it('lists the data folder’s entries but its backups, the hidden licence copy and the HMRC device ID, and names what only the person can remove', () => {
    const plan = removalPlan(input(), standIn(MADE))
    expect(plan.state).toBe('ready')
    if (plan.state !== 'ready') return
    // The data folder holds the backups, so it goes entry by entry and the backups stay; the logs and the profile are inside it.
    expect(plan.items.map((x) => x.path)).toEqual([`${ROOT}/Cookies`, `${ROOT}/aeterna.db`, `${ROOT}/database-key.json`, `${ROOT}/documents`, `${ROOT}/logs`, licenceOutsideCopy(HOME), hmrcDeviceIdFile(HOME)])
    expect(plan.items.some((x) => x.path.includes('backups'))).toBe(false)
    expect(plan.kept).toEqual([`${ROOT}/backups`])
    expect(plan.leftForYou.join(' ')).toContain('Applications')
    expect(plan.leftForYou.join(' ')).toContain(KEYCHAIN_ITEM)
  })

  it('lists a data folder kept elsewhere on this Mac whole, with the profile and its logs', () => {
    const root = '/Users/made-up/Practice data'
    const plan = removalPlan(input({ dataRoot: root, logs: `${root}/logs`, backups: ['/Volumes/Backup disk/AETERNA'] }), standIn([`${root}/aeterna.db`, `${root}/logs/app.log`, `${ROOT}/data-location.json`, '/Volumes/Backup disk/AETERNA/x.aeb']))
    expect(plan.state === 'ready' && plan.items.map((x) => x.what)).toEqual(['The data folder', 'The app’s browser profile'])
    expect(plan.state === 'ready' && plan.kept).toEqual([])
  })

  it('refuses a network data folder, one another computer has open, and a path too high to be the app’s own', () => {
    expect(removalPlan(input({ dataKind: 'network' }), standIn(MADE)).state).toBe('refused')
    expect(removalPlan(input({ lease: 'fresh' }), standIn(MADE)).state).toBe('refused')
    expect(removalPlan(input({ dataRoot: HOME }), standIn(MADE)).state).toBe('refused')
    expect(removalPlan(input({ logs: '/Users' }), standIn(MADE)).state).toBe('refused')
    expect(removalPlan(input({ userData: '/tmp/x' }), standIn(MADE)).state).toBe('refused')
    expect(removalPlan(input({ dataRoot: 'relative/folder' }), standIn(MADE)).state).toBe('refused')
  })

  it('refuses the home folder and its parents when the home is deep enough to pass the depth rule', () => {
    const deep = '/Volumes/Data/Users/made-up'
    const root = `${deep}/Library/Application Support/AETERNA CRM`
    const files = [`${root}/aeterna.db`, `${root}/logs/app.log`, licenceOutsideCopy(deep), hmrcDeviceIdFile(deep)]
    const at = (over: Partial<RemovalInput>): RemovalInput => input({ home: deep, dataRoot: root, logs: `${root}/logs`, userData: root, backups: [`${root}/backups`], ...over })
    // The same Mac with the app's own folder: ready, so the refusals below come from the home rule alone.
    expect(removalPlan(at({}), standIn(files)).state).toBe('ready')
    for (const dataRoot of [deep, '/Volumes/Data/Users']) {
      const plan = removalPlan(at({ dataRoot }), standIn(files))
      expect(plan.state).toBe('refused')
      expect('items' in plan).toBe(false)
    }
  })

  it('never lists a backup folder, even one that is a listed folder itself', () => {
    const plan = removalPlan(input({ backups: [`${ROOT}/logs`, `${ROOT}/backups`] }), standIn(MADE))
    expect(plan.state === 'ready' && plan.items.map((x) => x.path).filter((p) => p.includes('/logs') || p.includes('/backups'))).toEqual([])
  })

  it('is unavailable on Windows and looks at nothing', () => {
    const fs = standIn(MADE)
    const spy = vi.spyOn(fs, 'exists')
    const plan = removalPlan(input({ platform: 'win32', home: 'C:\\Users\\made-up', dataRoot: 'C:\\Users\\made-up\\AppData\\Roaming\\AETERNA CRM' }), fs)
    expect(plan.state).toBe('unavailable')
    expect(spy).not.toHaveBeenCalled()
    expect(removalPlan(input({ platform: 'linux' }), fs).state).toBe('unavailable')
  })
})

describe('removeThisMac', () => {
  it('closes the database, deletes what the plan lists, then quits', async () => {
    const fs = standIn(MADE)
    const order: string[] = []
    const result = await removeThisMac(input(), { fs, closeDatabase: () => order.push('close'), quit: () => order.push('quit') })
    expect(order).toEqual(['close', 'quit'])
    expect('removed' in result && result.removed).toHaveLength(7)
    expect(fs.exists(`${ROOT}/aeterna.db`)).toBe(false)
    expect(fs.exists(licenceOutsideCopy(HOME))).toBe(false)
    expect(fs.exists(`${ROOT}/backups/2026-12-01.aeb`)).toBe(true)
  })

  it('carries on past a path it can’t delete and says which', async () => {
    const fs = standIn(MADE)
    fs.failOn = `${ROOT}/documents`
    const result = await removeThisMac(input(), { fs, closeDatabase: () => undefined, quit: () => undefined })
    expect('failed' in result && result.failed).toEqual([{ path: `${ROOT}/documents`, message: 'Operation not permitted' }])
    expect(fs.exists(`${ROOT}/aeterna.db`)).toBe(false)
  })

  it('touches nothing when the plan isn’t ready: no close, no delete, no quit', async () => {
    const fs = standIn(MADE)
    const close = vi.fn()
    const quit = vi.fn()
    const result = await removeThisMac(input({ platform: 'win32' }), { fs, closeDatabase: close, quit })
    expect(result).toMatchObject({ state: 'unavailable' })
    expect(close).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    expect(fs.removed).toEqual([])
  })
})
