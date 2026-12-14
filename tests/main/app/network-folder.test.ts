/**
 * Making a new practice in a shared network folder, or opening the one there
 * (07 §60.3, OD-105; P6.5): `chooseNetworkFolder` behind the `networkFolders`
 * switch, during setup only. Real folders in a scratch directory stand in for
 * the share: AETERNA_ROOT_KIND=network makes one count as a network folder,
 * as a copy run from source allows (07 §57.2), and the chooser, the sync
 * check, the restart and the log are fakes. After every case the pointer's
 * bytes are read back: written only for `restarting`, and nothing else is
 * written to the folder or to the PC folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { NETWORK_FOLDER_CHOOSER_TITLE, NETWORK_FOLDER_TOKEN_MS, chooseNetworkFolder, forgetNetworkFolderTokens, type NetworkFolderDeps } from '@main/app/network-folder'
import { DATABASE_FILE, dataLocationFile } from '@main/app/paths'
import type { SyncFolderCheck } from '@main/app/sync-folders'

const scratch: string[] = []

function tempDir(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `aeterna-network-folder-${name}-`))
  scratch.push(dir)
  return dir
}

afterEach(() => {
  forgetNetworkFolderTokens()
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** 30 November 2026 at 09:30, this PC's time. */
const NOW = new Date(2026, 10, 30, 9, 30)
/** 09:12 the same morning, this PC's time. */
const SINCE = new Date(2026, 10, 30, 9, 12).toISOString()

interface World {
  /** The share: a folder in the scratch directory. */
  share: string
  /** The share's real path, which the pointer must name. */
  real: string
  appData: string
  deps: NetworkFolderDeps
  /** The titles the chooser was shown with. */
  chooserShown: string[]
  /** The pointer's text when each restart was asked for. */
  restarts: Array<string | null>
  logs: string[]
  clock: { now: Date }
  /** The pointer's bytes, or null when there is none. */
  pointer(): string | null
  /** What is in the PC folder (the standard folder under appData). */
  pcFolder(): string[]
  call(input: unknown): ReturnType<typeof chooseNetworkFolder>
}

interface WorldOptions {
  networkFolders?: boolean
  setupNeeded?: boolean
  /** False makes the share count as a folder on this PC. */
  network?: boolean
  /** What the chooser answers; the share by default. */
  choose?: (share: string) => string | null
  sync?: (path: string) => SyncFolderCheck
  probeWrite?: (root: string) => void
}

function world(o: WorldOptions = {}): World {
  const share = tempDir('share')
  const appData = tempDir('appdata')
  const chooserShown: string[] = []
  const restarts: Array<string | null> = []
  const logs: string[] = []
  const clock = { now: NOW }
  const pointer = (): string | null => (existsSync(dataLocationFile(appData)) ? readFileSync(dataLocationFile(appData), 'utf8') : null)
  const deps: NetworkFolderDeps = {
    networkFolders: o.networkFolders ?? true,
    setupNeeded: () => o.setupNeeded ?? true,
    chooseFolder: async (title) => {
      chooserShown.push(title)
      return o.choose ? o.choose(share) : share
    },
    appData: () => appData,
    env: o.network === false ? {} : { AETERNA_ROOT_KIND: 'network' },
    packaged: false,
    self: { pc: 'PC-A', user: 'jane' },
    now: () => clock.now,
    restart: () => void restarts.push(pointer()),
    log: (message) => void logs.push(message),
    syncFolder: o.sync ?? (() => ({ recognised: false, error: null })),
    ...(o.probeWrite ? { probeWrite: o.probeWrite } : {})
  }
  return {
    share,
    real: realpathSync.native(share),
    appData,
    deps,
    chooserShown,
    restarts,
    logs,
    clock,
    pointer,
    pcFolder: () => (existsSync(join(appData, 'AETERNA CRM')) ? readdirSync(join(appData, 'AETERNA CRM')).sort() : []),
    call: (input) => chooseNetworkFolder(input, deps)
  }
}

/** The pointer's bytes for `root`, exactly. */
const pointerFor = (root: string): string => `{\n  "version": 1,\n  "root": ${JSON.stringify(root)}\n}\n`

const holdPractice = (dir: string): void => writeFileSync(join(dir, DATABASE_FILE), 'not really a database')

const lockOf = (pc: string, user: string): string => `${JSON.stringify({ version: 1, pcId: 'B7K2M9Q4R8T1V6W3X5Y0Z2A4C6', pc, user, since: SINCE, counter: 4 }, null, 2)}\n`

const leaseOf = (pc: string, user: string, heartbeat: Date): string => `${JSON.stringify({ version: 1, pc, user, since: SINCE, heartbeat: heartbeat.toISOString() }, null, 2)}\n`

/** Nothing written: no pointer, no restart, the folder as it was, and the PC folder untouched. */
function expectNothingWritten(w: World, folder: string[]): void {
  expect(w.pointer()).toBeNull()
  expect(w.restarts).toEqual([])
  expect(readdirSync(w.share).sort()).toEqual([...folder].sort())
  expect(w.pcFolder()).toEqual([])
}

describe('a new practice in an empty network folder', () => {
  it('writes the pointer naming the folder’s real path, then restarts, and writes nothing else', async () => {
    const w = world()
    expect(await w.call({ purpose: 'new' })).toEqual({ outcome: 'restarting', root: w.real })
    expect(w.chooserShown).toEqual([NETWORK_FOLDER_CHOOSER_TITLE])
    expect(w.pointer()).toBe(pointerFor(w.real))
    // The pointer was whole before the restart was asked for, and nothing else is in the PC folder.
    expect(w.restarts).toEqual([pointerFor(w.real)])
    expect(w.pcFolder()).toEqual(['data-location.json'])
    // The probe file was removed; no database, key, lease or folder is made in the share here.
    expect(readdirSync(w.share)).toEqual([])
    expect(w.logs).toHaveLength(1)
    expect(w.logs[0]).toContain(w.real)
    expect(w.logs[0]).toContain('a new practice')
  })

  it('counts a folder holding only what a system or a NAS puts there by itself as empty', async () => {
    const w = world()
    for (const name of ['desktop.ini', '.DS_Store', '#recycle']) writeFileSync(join(w.share, name), '')
    expect(await w.call({ purpose: 'new' })).toEqual({ outcome: 'restarting', root: w.real })
    expect(w.pointer()).toBe(pointerFor(w.real))
  })

  it('stores a folder reached through a link (a mapped drive) by its real path', async () => {
    let drive = ''
    const w = world({ choose: () => drive })
    const target = join(w.share, 'Practice')
    mkdirSync(target)
    drive = `${w.share}-drive`
    scratch.push(drive)
    symlinkSync(target, drive, 'junction')
    const real = realpathSync.native(target)
    expect(await w.call({ purpose: 'new' })).toEqual({ outcome: 'restarting', root: real })
    expect(w.pointer()).toBe(pointerFor(real))
    expect(w.pointer()).not.toContain('-drive')
  })

  it('answers null, writing nothing, when the chooser is cancelled', async () => {
    const w = world({ choose: () => null })
    expect(await w.call({ purpose: 'new' })).toBeNull()
    expectNothingWritten(w, [])
  })
})

describe('opening the practice already in a network folder', () => {
  it('writes the pointer, replacing an earlier one, then restarts; the folder is left as it was', async () => {
    const w = world()
    holdPractice(w.share)
    mkdirSync(join(w.appData, 'AETERNA CRM'), { recursive: true })
    writeFileSync(dataLocationFile(w.appData), pointerFor('/somewhere/else'))
    expect(await w.call({ purpose: 'open' })).toEqual({ outcome: 'restarting', root: w.real })
    expect(w.pointer()).toBe(pointerFor(w.real))
    expect(w.restarts).toEqual([pointerFor(w.real)])
    expect(readdirSync(w.share)).toEqual([DATABASE_FILE])
    expect(w.pcFolder()).toEqual(['data-location.json'])
    expect(w.logs[0]).toContain('the practice already there')
  })

  it('opens a folder whose version 1 lease has gone stale, or whose lock names this computer (start-up judges that one)', async () => {
    const stale = world()
    holdPractice(stale.share)
    writeFileSync(join(stale.share, 'data-lease.json'), leaseOf('PC-C', 'carol', new Date(NOW.getTime() - 10 * 60_000)))
    expect(await stale.call({ purpose: 'open' })).toEqual({ outcome: 'restarting', root: stale.real })
    expect(stale.pointer()).toBe(pointerFor(stale.real))

    const own = world()
    holdPractice(own.share)
    writeFileSync(join(own.share, 'data-lease.lock'), lockOf('pc-a', 'jane'))
    expect(await own.call({ purpose: 'open' })).toEqual({ outcome: 'restarting', root: own.real })
    expect(own.pointer()).toBe(pointerFor(own.real))
  })
})

describe('a folder that doesn’t match its purpose', () => {
  it('new, with a practice there: mismatch with a token, then open with the token uses that folder without the chooser', async () => {
    const w = world()
    holdPractice(w.share)
    const first = await w.call({ purpose: 'new' })
    expect(first).toEqual({ outcome: 'mismatch', token: expect.any(String), holdsPractice: true, root: w.real })
    expectNothingWritten(w, [DATABASE_FILE])
    const token = first?.outcome === 'mismatch' ? first.token : ''
    expect(await w.call({ purpose: 'open', token })).toEqual({ outcome: 'restarting', root: w.real })
    expect(w.chooserShown).toHaveLength(1)
    expect(w.pointer()).toBe(pointerFor(w.real))
    // Used once: the token is gone.
    await expect(w.call({ purpose: 'open', token })).rejects.toMatchObject({ code: 'invalid', field: 'token' })
  })

  it('open, with no practice there: mismatch saying so, then new with the token makes the practice there', async () => {
    const w = world()
    const first = await w.call({ purpose: 'open' })
    expect(first).toEqual({ outcome: 'mismatch', token: expect.any(String), holdsPractice: false, root: w.real })
    expectNothingWritten(w, [])
    const token = first?.outcome === 'mismatch' ? first.token : ''
    expect(await w.call({ purpose: 'new', token })).toEqual({ outcome: 'restarting', root: w.real })
    expect(w.chooserShown).toHaveLength(1)
    expect(w.pointer()).toBe(pointerFor(w.real))
  })

  it('new, in a folder holding other files and no practice: mismatch, holdsPractice false', async () => {
    const w = world()
    writeFileSync(join(w.share, 'notes.txt'), 'someone else’s file')
    expect(await w.call({ purpose: 'new' })).toEqual({ outcome: 'mismatch', token: expect.any(String), holdsPractice: false, root: w.real })
    expectNothingWritten(w, ['notes.txt'])
  })

  it('keeps a token for half an hour, and refuses an unknown one, writing nothing', async () => {
    const w = world()
    holdPractice(w.share)
    const first = await w.call({ purpose: 'new' })
    const token = first?.outcome === 'mismatch' ? first.token : ''
    w.clock.now = new Date(NOW.getTime() + NETWORK_FOLDER_TOKEN_MS + 1)
    await expect(w.call({ purpose: 'open', token })).rejects.toMatchObject({ code: 'invalid', field: 'token' })
    await expect(w.call({ purpose: 'open', token: 'not-a-token' })).rejects.toMatchObject({ code: 'invalid', field: 'token' })
    expect(w.chooserShown).toHaveLength(1)
    expectNothingWritten(w, [DATABASE_FILE])
  })
})

describe('folders it refuses, saying why and writing nothing', () => {
  it('a folder a sync program keeps, offered for backups instead', async () => {
    const judged: string[] = []
    const w = world({
      sync: (path) => {
        judged.push(path)
        return { recognised: true, program: 'OneDrive', root: path, realPath: path, by: 'reported' }
      }
    })
    const answer = await w.call({ purpose: 'new' })
    expect(answer).toMatchObject({ outcome: 'refused', reason: 'sync_folder' })
    expect(answer?.outcome === 'refused' ? answer.message : '').toMatch(/OneDrive.*backups/)
    expect(judged).toEqual([w.real])
    expectNothingWritten(w, [])
  })

  it('a folder on this PC', async () => {
    const w = world({ network: false })
    holdPractice(w.share)
    expect(await w.call({ purpose: 'open' })).toMatchObject({ outcome: 'refused', reason: 'local_folder' })
    expectNothingWritten(w, [DATABASE_FILE])
  })

  it('a folder it can’t write to, or can’t reach', async () => {
    const w = world({
      probeWrite: () => {
        throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' })
      }
    })
    expect(await w.call({ purpose: 'new' })).toMatchObject({ outcome: 'refused', reason: 'not_writable' })
    expectNothingWritten(w, [])

    const gone = world({ choose: (share) => join(share, 'not-there') })
    expect(await gone.call({ purpose: 'new' })).toMatchObject({ outcome: 'refused', reason: 'not_writable' })
    expectNothingWritten(gone, [])
  })

  it('a folder whose lock another PC holds, naming the PC, the person and since when', async () => {
    const w = world()
    holdPractice(w.share)
    writeFileSync(join(w.share, 'data-lease.lock'), lockOf('PC-B', 'bob'))
    expect(await w.call({ purpose: 'open' })).toEqual({
      outcome: 'refused',
      reason: 'in_use',
      message: 'In use on PC-B (bob) since 09:12. One PC at a time can use the practice’s data.'
    })
    expectNothingWritten(w, [DATABASE_FILE, 'data-lease.lock'])
  })

  it('a folder whose version 1 lease is fresh, or whose lock can’t be read', async () => {
    const fresh = world()
    holdPractice(fresh.share)
    writeFileSync(join(fresh.share, 'data-lease.json'), leaseOf('PC-C', 'carol', new Date(NOW.getTime() - 60_000)))
    expect(await fresh.call({ purpose: 'open' })).toEqual({
      outcome: 'refused',
      reason: 'in_use',
      message: 'In use on PC-C (carol) since 09:12. One PC at a time can use the practice’s data.'
    })
    expectNothingWritten(fresh, [DATABASE_FILE, 'data-lease.json'])

    const unreadable = world()
    holdPractice(unreadable.share)
    writeFileSync(join(unreadable.share, 'data-lease.lock'), '')
    expect(await unreadable.call({ purpose: 'open' })).toEqual({
      outcome: 'refused',
      reason: 'in_use',
      message: 'In use on another PC. One PC at a time can use the practice’s data.'
    })
    expectNothingWritten(unreadable, [DATABASE_FILE, 'data-lease.lock'])
  })
})

describe('when it answers before looking at anything', () => {
  it('answers unavailable while the networkFolders switch is off', async () => {
    const w = world({ networkFolders: false })
    holdPractice(w.share)
    await expect(w.call({ purpose: 'open' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.chooserShown).toEqual([])
    expectNothingWritten(w, [DATABASE_FILE])
  })

  it('refuses a call outside setup (a person on record or a firm saved): changing place goes through backup and restore', async () => {
    const w = world({ setupNeeded: false })
    const refusal = w.call({ purpose: 'new' })
    await expect(refusal).rejects.toMatchObject({ code: 'conflict' })
    await expect(w.call({ purpose: 'new' })).rejects.toThrow(/backup and restore it/)
    expect(w.chooserShown).toEqual([])
    expectNothingWritten(w, [])
  })

  it('refuses a request without a purpose it knows, before the chooser', async () => {
    const w = world()
    await expect(w.call({ purpose: 'move' })).rejects.toMatchObject({ code: 'invalid', field: 'purpose' })
    await expect(w.call(undefined)).rejects.toMatchObject({ code: 'invalid', field: 'purpose' })
    expect(w.chooserShown).toEqual([])
    expectNothingWritten(w, [])
  })
})
