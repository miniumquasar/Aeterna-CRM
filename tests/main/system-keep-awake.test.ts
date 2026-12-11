/**
 * Keeping the Mac awake through a long job (P9.75d, M-063): whileAwake holds
 * Electron's powerSaveBlocker in its 'prevent-app-suspension' mode for the
 * job and always lets go after it, a job that fails included; a blocker that
 * can't start leaves the job to run; and off a Mac the blocker is never
 * touched. A backup runs inside it, and so do a workbook's preview and its
 * import through their channels (P9.75e). A stand-in replaces Electron's
 * blocker.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { makeBackup, type BackupSource } from '@main/backup/create'
import { namedFor } from '@main/backup/store'
import { setImportPlatform } from '@main/import/platform'
import { setAwakeBlocker, whileAwake, type AwakeBlocker } from '@main/system/keep-awake'
import { actorFor, createTestDb } from '../helpers/db'
import { createTestIpc } from '../helpers/ipc'
import { cleanUp, practice, type Practice } from './backup/helpers'
import { count, fixtureFile, NOW } from './import/helpers'

afterEach(() => {
  setAwakeBlocker(null)
  cleanUp()
})

/** A stand-in for Electron's powerSaveBlocker that writes down each call, ids from 42. */
function standIn(note: (event: string) => void = () => undefined): AwakeBlocker & { calls: string[] } {
  const calls: string[] = []
  let next = 41
  return {
    calls,
    start(type) {
      next++
      note(`start ${next}`)
      calls.push(`start ${type} ${next}`)
      return next
    },
    stop(id) {
      note(`stop ${id}`)
      calls.push(`stop ${id}`)
      return true
    }
  }
}

describe('whileAwake (P9.75d)', () => {
  it('on a Mac holds off idle sleep for the job and lets go after it', async () => {
    const blocker = standIn()
    setAwakeBlocker(blocker)
    expect(await whileAwake(async () => (blocker.calls.push('job'), 7), 'darwin')).toBe(7)
    expect(blocker.calls).toEqual(['start prevent-app-suspension 42', 'job', 'stop 42'])
  })

  it('lets go when the job fails too, and passes its error on', async () => {
    const blocker = standIn()
    setAwakeBlocker(blocker)
    await expect(
      whileAwake(async () => {
        blocker.calls.push('job')
        throw new Error('the drive was unplugged')
      }, 'darwin')
    ).rejects.toThrow('the drive was unplugged')
    expect(blocker.calls).toEqual(['start prevent-app-suspension 42', 'job', 'stop 42'])
  })

  it('runs the job when the blocker can’t be started, and stops nothing', async () => {
    const stop = vi.fn()
    setAwakeBlocker({
      start: () => {
        throw new Error('no power service')
      },
      stop
    })
    expect(await whileAwake(async () => 'done', 'darwin')).toBe('done')
    expect(stop).not.toHaveBeenCalled()
  })

  it('gives the job’s result when the blocker can’t be stopped', async () => {
    setAwakeBlocker({
      start: () => 3,
      stop: () => {
        throw new Error('already gone')
      }
    })
    expect(await whileAwake(async () => 'done', 'darwin')).toBe('done')
  })

  it('takes Electron’s powerSaveBlocker on a Mac when no stand-in is installed', async () => {
    const start = vi.fn(() => 9)
    const stop = vi.fn(() => true)
    vi.doMock('electron', () => ({ powerSaveBlocker: { start, stop } }))
    try {
      expect(await whileAwake(async () => 'done', 'darwin')).toBe('done')
      expect(start).toHaveBeenCalledWith('prevent-app-suspension')
      expect(stop).toHaveBeenCalledWith(9)
    } finally {
      vi.doUnmock('electron')
    }
  })

  it('on Windows (and Linux) runs the job without touching the blocker', async () => {
    const blocker = standIn()
    setAwakeBlocker(blocker)
    for (const platform of ['win32', 'linux'] as const) expect(await whileAwake(async () => (blocker.calls.push(`job on ${platform}`), platform), platform)).toBe(platform)
    expect(blocker.calls).toEqual(['job on win32', 'job on linux'])
    // Nor is Electron's own blocker loaded or called.
    setAwakeBlocker(null)
    const start = vi.fn(() => 9)
    vi.doMock('electron', () => ({ powerSaveBlocker: { start, stop: vi.fn() } }))
    try {
      expect(await whileAwake(async () => 'done', 'win32')).toBe('done')
      expect(start).not.toHaveBeenCalled()
    } finally {
      vi.doUnmock('electron')
    }
  })
})

describe('a backup keeps the Mac awake (P9.75d)', () => {
  const partner = actorFor('partner')
  const source = (p: Practice): BackupSource => ({
    db: p.db,
    dbPath: p.paths.database,
    docsDir: p.paths.documents,
    workDir: join(p.paths.root, 'backup-work'),
    databaseKey: p.key,
    appVersion: '1.0.0-test',
    fileName: namedFor('Alder & Birch LLP'),
    now: () => new Date('2026-10-12T09:00:00Z')
  })
  const backups = (p: Practice): number => (p.db.prepare('SELECT count(*) AS n FROM backups').get() as { n: number }).n

  it('on a Mac the whole backup runs inside whileAwake: held before it starts, let go once it is recorded', async () => {
    const p = practice()
    p.addDocument('CL0001/letter.pdf', 'A MADE UP LETTER')
    const blocker = standIn((event) => blocker.calls.push(`${event}: ${backups(p)} backups`))
    setAwakeBlocker(blocker)
    await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null, log: createMemoryLogger(), platform: 'darwin' })
    expect(blocker.calls).toEqual(['start 42: 0 backups', 'start prevent-app-suspension 42', 'stop 42: 1 backups', 'stop 42'])
  })

  it('on a Mac a backup that fails lets go too', async () => {
    const p = practice()
    const blocker = standIn()
    setAwakeBlocker(blocker)
    // The backup folder is a file: nothing can be written there.
    const store = join(p.paths.root, 'not-a-folder')
    writeFileSync(store, 'a file')
    await expect(makeBackup(source(p), store, { kind: 'manual', actor: partner, note: null, log: createMemoryLogger(), platform: 'darwin' })).rejects.toThrow()
    expect(blocker.calls).toEqual(['start prevent-app-suspension 42', 'stop 42'])
    expect(backups(p)).toBe(0)
  })

  it('on Windows a backup never touches the blocker', async () => {
    const p = practice()
    const blocker = standIn()
    setAwakeBlocker(blocker)
    await makeBackup(source(p), join(p.paths.root, 'backups'), { kind: 'manual', actor: partner, note: null, platform: 'win32' })
    expect(blocker.calls).toEqual([])
    expect(backups(p)).toBe(1)
  })
})

describe('a workbook import keeps the Mac awake (P9.75e)', () => {
  const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
  afterEach(() => {
    Object.defineProperty(process, 'platform', realPlatform)
    setImportPlatform(null)
  })

  /** Chooses, previews and imports the fabricated workbook through the real channels, the preview and the import on `platform`. */
  async function importOn(platform: NodeJS.Platform): Promise<{ calls: string[]; clients: number }> {
    const { db } = createTestDb()
    const ipc = createTestIpc(db, { now: () => NOW })
    ipc.signInAs('partner')
    const workbook = (await fixtureFile()).path
    setImportPlatform({ chooseWorkbook: async () => workbook })
    const clients = (): number => count(db, 'clients')
    const blocker = standIn((event) => blocker.calls.push(`${event}: ${clients()} clients`))
    setAwakeBlocker(blocker)
    const chosen = await ipc.ok('import.chooseFile', undefined)
    Object.defineProperty(process, 'platform', { ...realPlatform, value: platform })
    const preview = await ipc.ok('import.preview', { token: chosen!.token })
    blocker.calls.push('previewed')
    await ipc.ok('import.commit', { token: chosen!.token, fingerprint: preview.fingerprint })
    return { calls: blocker.calls, clients: clients() }
  }

  it('on a Mac the preview and the import each run inside whileAwake, let go once each is done', async () => {
    const mac = await importOn('darwin')
    expect(mac.calls).toEqual([
      'start 42: 0 clients',
      'start prevent-app-suspension 42',
      'stop 42: 0 clients',
      'stop 42',
      'previewed',
      'start 43: 0 clients',
      'start prevent-app-suspension 43',
      'stop 43: 7 clients',
      'stop 43'
    ])
    expect(mac.clients).toBe(7)
  })

  it('on Windows the preview and the import never touch the blocker, and import the same', async () => {
    const windows = await importOn('win32')
    expect(windows.calls).toEqual(['previewed'])
    expect(windows.clients).toBe(7)
  })
})
