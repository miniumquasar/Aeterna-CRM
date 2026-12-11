/**
 * Start-up's choices for this PC: where the copies live (a test or smoke
 * run keeps every one inside its own data folder; an installed copy always
 * uses the real places), which signing keys are trusted (an installed copy
 * never trusts the development key), the gate the registry asks, and a
 * network folder two PCs share (07 §56.6). And the licence's desktop
 * notifier, set at start-up step 5 (P9.76b): silent on a Mac, with the one
 * fallback it shares with the deadline notices; exactly as it was elsewhere.
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createMemoryLogger } from '@main/app/logger'
import { NOTIFICATIONS_MISSING_NOTICE, notificationsMissing, resetNotificationsMissing } from '@main/app/mac-notify'
import { clearStartupNotices, startupNotices } from '@main/app/notices'
import { BESIDE_COPY, DATA_FOLDER_COPY, ISOLATED_FOLDER, bootLicence, isolatedRun, licenceCopies, sharesDataFolder, trustedKeysFor, type LicenceEnvironment } from '@main/licence/boot'
import { DEVELOPMENT_KEY_ID, DEVELOPMENT_PUBLIC_KEY } from '@main/licence/dev-key'
import { isReadOnly, licenceHolder, licensedFileName } from '@main/licence/gate'
import { readMachineIdentity } from '@main/licence/machine'
import { setLicenceService } from '@main/licence/runtime'
import { licenceDesktopNotifier, type LicenceNotification } from '@main/licence/startup'
import type { MachineIdentity } from '@main/licence/machine'
import { SEVERAL_PCS } from '@shared/several-pcs'
import { createTestDb, actorFor } from '../../helpers/db'
import { PC_1, PC_2, clock, fakeRegistry, vendor } from './helpers'

afterEach(() => setLicenceService(null))

const folders = () => {
  const base = mkdtempSync(join(tmpdir(), 'licence-boot-'))
  return { home: join(base, 'home'), appData: join(base, 'appData'), dataRoot: join(base, 'appData', 'AETERNA CRM') }
}

describe('where the copies live', () => {
  it('keeps every copy inside the data folder for a run from source with AETERNA_DATA_DIR (tests and smoke runs)', () => {
    const f = folders()
    const env = { platform: 'linux' as const, ...f, packaged: false, dataDirOverridden: true }
    expect(isolatedRun(env)).toBe(true)
    const sinks = licenceCopies(env)
    for (const s of sinks) s.write(s.name)
    expect(readFileSync(join(f.dataRoot, DATA_FOLDER_COPY), 'utf8')).toBe('data folder')
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'beside'), 'utf8')).toBe('file beside the data folder')
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'outside'), 'utf8')).toBe('outside')
  })

  it('uses the real places in an installed copy, whatever AETERNA_DATA_DIR says, so a new data folder can’t restart the trial', () => {
    const f = folders()
    const reg = fakeRegistry()
    const env = { platform: 'win32' as const, ...f, packaged: true, dataDirOverridden: true, reg: reg.run }
    expect(isolatedRun(env)).toBe(false)
    const sinks = licenceCopies(env)
    expect(sinks.map((s) => s.name)).toEqual(['data folder', 'file beside the data folder', 'registry'])
    for (const s of sinks) s.write(s.name)
    expect(readFileSync(join(f.appData, BESIDE_COPY), 'utf8')).toBe('file beside the data folder')
    expect(reg.values.has('LicenceState')).toBe(true)
  })

  it('uses ~/.config on Linux for a run from source without AETERNA_DATA_DIR', () => {
    const f = folders()
    const sinks = licenceCopies({ platform: 'linux', ...f, packaged: false, dataDirOverridden: false })
    sinks[2].write('outside')
    expect(readFileSync(join(f.home, '.config', '.aeternacrm'), 'utf8')).toBe('outside')
  })
})

describe('trusted signing keys', () => {
  it('are only public-keys.ts in an installed copy, plus the development key when run from source', () => {
    const published = { 0: 'a-real-public-key', [DEVELOPMENT_KEY_ID]: 'smuggled-in' }
    expect(trustedKeysFor(true, published)).toEqual({ 0: 'a-real-public-key' })
    expect(trustedKeysFor(false, published)).toEqual({ 0: 'a-real-public-key', [DEVELOPMENT_KEY_ID]: DEVELOPMENT_PUBLIC_KEY })
    expect(trustedKeysFor(true, {})).toEqual({})
  })
})

describe('this PC’s identity', () => {
  it('comes from the operating system, with a fallback that says so', () => {
    expect(readMachineIdentity('linux', { readFile: () => 'ABCDEF0123456789abcdef0123456789\n' })).toEqual({ id: 'linux:abcdef0123456789abcdef0123456789', source: 'os' })
    expect(readMachineIdentity('win32', { reg: () => '    MachineGuid    REG_SZ    1234ABCD-1234-1234-1234-1234567890AB\r\n' })).toEqual({ id: 'win32:1234abcd-1234-1234-1234-1234567890ab', source: 'os' })
    expect(readMachineIdentity('darwin', { exec: () => '  "IOPlatformUUID" = "ABC-DEF-123"\n' })).toEqual({ id: 'darwin:abc-def-123', source: 'os' })
    // P9.63a: the Mac's id comes from /usr/sbin/ioreg by its absolute path, with exactly these arguments.
    const ran: [string, string[]][] = []
    const ioreg = (file: string, args: string[]): string => {
      ran.push([file, args])
      return '  "IOPlatformUUID" = "ABC-DEF-123"\n'
    }
    expect(readMachineIdentity('darwin', { exec: ioreg })).toEqual({ id: 'darwin:abc-def-123', source: 'os' })
    expect(ran).toEqual([['/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']]])
    const fallback = readMachineIdentity('linux', { readFile: () => { throw new Error('missing') }, names: () => ({ host: 'PC-1', user: 'Pat' }) })
    expect(fallback).toEqual({ id: 'linux:fallback:pc-1:pat', source: 'fallback' })
  })
})

describe('the gate', () => {
  it('lets everything through before start-up step 5, then answers from the licence', () => {
    expect(isReadOnly()).toBe(false)
    expect(licenceHolder()).toBeNull()
    const v = vendor()
    const c = clock('2026-10-02')
    const { db } = createTestDb()
    const f = folders()
    const service = bootLicence({
      db,
      env: { platform: 'linux', ...f, packaged: true, dataDirOverridden: false },
      log: createMemoryLogger(),
      now: c,
      machine: PC_1,
      trustedKeys: { 0: v.publicKey }
    })
    expect(isReadOnly()).toBe(false)
    service.activate(v.key({ serial: 1, firm: 'Alder & Birch LLP' }), actorFor('partner'))
    expect(licenceHolder()).toBe('Alder & Birch LLP')
    expect(licensedFileName('Practice report', 'pdf', 'Our Firm', c.now)).toBe('Practice report - Alder & Birch LLP - 2026-10-02.pdf')
    c.set('2027-12-01')
    expect(isReadOnly()).toBe(true)
    expect(licenceHolder()).toBe('Alder & Birch LLP')
  })

  it('names the firm’s own record on export files during the trial', () => {
    expect(licensedFileName('Clients', 'xlsx', 'Our Firm', new Date('2026-10-02T12:00:00Z'))).toBe('Clients - Our Firm - 2026-10-02.xlsx')
  })
})

describe('a network folder several PCs share (07 §56.6)', () => {
  const TAMPER_WARNING = 'failed its seal check'
  const marks = (env: LicenceEnvironment): boolean[] => licenceCopies(env).map((s) => s.shared === true)

  it('marks only the data folder’s copy shared, for a network root with the switch on', () => {
    const f = folders()
    const installed = { platform: 'linux' as const, ...f, packaged: true, dataDirOverridden: false }
    expect(sharesDataFolder({ ...installed, rootKind: 'network', networkFolders: true })).toBe(true)
    expect(marks({ ...installed, rootKind: 'network', networkFolders: true })).toEqual([true, false, false])
    expect(marks({ ...installed, rootKind: 'network', networkFolders: false })).toEqual([false, false, false])
    expect(marks({ ...installed, rootKind: 'local', networkFolders: true })).toEqual([false, false, false])
    // The switch comes from SEVERAL_PCS when not given (off until P9.59).
    expect(marks({ ...installed, rootKind: 'network' })[0]).toBe(SEVERAL_PCS.networkFolders)
    // Without a kind passed, dataRootKind's: a share's UNC path is a network root, a temporary folder isn't.
    expect(marks({ ...installed, dataRoot: '//nas/practice/AETERNA CRM', networkFolders: true })).toEqual([true, false, false])
    expect(marks({ ...installed, networkFolders: true })).toEqual([false, false, false])
  })

  it('keeps an isolated run’s copies as today, inside its own data folder and unmarked, whatever the root', () => {
    const f = folders()
    const env = { platform: 'linux' as const, ...f, packaged: false, dataDirOverridden: true, rootKind: 'network' as const, networkFolders: true }
    expect(sharesDataFolder(env)).toBe(false)
    const sinks = licenceCopies(env)
    expect(sinks.map((s) => [s.name, s.shared === true])).toEqual([
      ['data folder', false],
      ['file beside the data folder', false],
      ['outside', false]
    ])
    for (const s of sinks) s.write(s.name)
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'beside'), 'utf8')).toBe('file beside the data folder')
    expect(readFileSync(join(f.dataRoot, ISOLATED_FOLDER, 'outside'), 'utf8')).toBe('outside')
  })

  /** One data folder and one database on a share, and two PCs, each with its own home and application-data folders. */
  const network = (networkFolders: boolean) => {
    const base = mkdtempSync(join(tmpdir(), 'licence-network-'))
    const dataRoot = join(base, 'nas', 'AETERNA CRM')
    const { db } = createTestDb()
    const v = vendor()
    const c = clock('2026-10-02')
    const log = createMemoryLogger()
    const start = (machine: MachineIdentity, name: string) =>
      bootLicence({
        db,
        env: {
          platform: 'linux',
          home: join(base, name, 'home'),
          appData: join(base, name, 'appData'),
          dataRoot,
          packaged: true,
          dataDirOverridden: false,
          rootKind: 'network',
          networkFolders
        },
        log,
        now: c,
        machine,
        trustedKeys: { 0: v.publicKey }
      })
    return { v, c, log, dataRoot, start }
  }

  it('lets two PCs take turns on one folder and one database: no tamper warning, a trial each, and a key entered on one seen on the other', () => {
    const n = network(true)
    const pcs = [
      { machine: PC_1, name: 'pc-1', trialStartedOn: '2026-10-02' },
      { machine: PC_2, name: 'pc-2', trialStartedOn: '2026-10-03' }
    ]
    const key = n.v.key({ serial: 47, firm: 'Alder & Birch LLP', issuedOn: '2026-10-06' })
    for (let turn = 0; turn < 10; turn += 1) {
      const pc = pcs[turn % 2]
      const service = n.start(pc.machine, pc.name)
      const s = service.status(n.c.now)
      expect(n.log.lines.filter((l) => l.includes(TAMPER_WARNING))).toEqual([])
      expect(s).toMatchObject({ trialStartedOn: pc.trialStartedOn, trialForfeited: false })
      // PC 1 enters the key on its third start (turn 4); PC 2 sees it from its next start on.
      if (turn < 4) expect(s.state).toBe('trial')
      if (turn === 4) service.activate(key, actorFor('partner'))
      if (turn >= 4) {
        expect(service.status(n.c.now)).toMatchObject({ state: 'licensed', licensedTo: 'Alder & Birch LLP', trialStartedOn: pc.trialStartedOn })
        expect(service.keys().map((k) => k.standing)).toEqual(['current'])
      }
      n.c.days(1)
    }
    expect(JSON.parse(readFileSync(join(n.dataRoot, DATA_FOLDER_COPY), 'utf8')).data.keys).toHaveLength(1)
    expect(n.log.lines.filter((l) => l.includes('First run on this PC'))).toHaveLength(2)
  })

  it('with the switch off, as today, the second PC finds the first PC’s copies tampered and its trial used up', () => {
    const n = network(false)
    n.start(PC_1, 'pc-1')
    n.c.days(1)
    const second = n.start(PC_2, 'pc-2').status(n.c.now)
    expect(n.log.lines.filter((l) => l.includes(TAMPER_WARNING))).toHaveLength(1)
    expect(second).toMatchObject({ state: 'trial_expired', trialForfeited: true, trialStartedOn: null })
  })
})

/** A stand-in for Electron's Notification: what it was made with, its listeners, and how often it was shown. */
class FakeNotification implements LicenceNotification {
  static supported = true
  static made: FakeNotification[] = []
  static isSupported(): boolean {
    return FakeNotification.supported
  }
  readonly listeners = new Map<string, () => void>()
  shownCount = 0
  constructor(readonly options: { title: string; body: string; silent?: boolean }) {
    FakeNotification.made.push(this)
  }
  on(event: 'click' | 'failed', listener: () => void): this {
    this.listeners.set(event, listener)
    return this
  }
  show(): void {
    this.shownCount += 1
  }
}

describe('the licence’s desktop notifier (licenceDesktopNotifier)', () => {
  beforeEach(() => {
    FakeNotification.supported = true
    FakeNotification.made = []
    resetNotificationsMissing()
    clearStartupNotices()
  })

  afterEach(() => {
    resetNotificationsMissing()
    clearStartupNotices()
  })

  it('on a Mac is silent, and a click still reaches the notice', () => {
    const show = licenceDesktopNotifier(FakeNotification, 'darwin')
    let clicked = 0
    expect(show({ title: 'The licence ends in 12 days', body: 'Renew it.', onClick: () => (clicked += 1) })).toBe(true)
    expect(FakeNotification.made.map((n) => n.options)).toEqual([{ title: 'The licence ends in 12 days', body: 'Renew it.', silent: true }])
    expect(FakeNotification.made[0].shownCount).toBe(1)
    expect([...FakeNotification.made[0].listeners.keys()]).toEqual(['click', 'failed'])
    FakeNotification.made[0].listeners.get('click')?.()
    expect(clicked).toBe(1)
  })

  it('on a Mac sounds for a danger notice (the grace reminder) and is silent for the rest (P9.76o)', () => {
    const show = licenceDesktopNotifier(FakeNotification, 'darwin')
    show({ title: 'The AETERNA CRM licence has ended', body: 'Renew it.', severity: 'danger' })
    show({ title: 'The free trial ends in 6 days', body: '', severity: 'warning' })
    show({ title: 'The free trial ends in 29 days', body: '', severity: 'info' })
    show({ title: 'Success', body: '', severity: 'success' })
    show({ title: 'None', body: '' })
    expect(FakeNotification.made.map((n) => n.options.silent)).toEqual([false, true, true, true, true])
  })

  it('on a Mac says once that notices aren’t shown when they aren’t supported from the start (P9.76o)', () => {
    FakeNotification.supported = false
    const show = licenceDesktopNotifier(FakeNotification, 'darwin')
    expect(show({ title: 'The AETERNA CRM licence has ended', body: '', severity: 'danger' })).toBe(false)
    expect(FakeNotification.made).toEqual([])
    expect(startupNotices()).toEqual([{ level: 'info', message: NOTIFICATIONS_MISSING_NOTICE, at: expect.any(String) }])
    expect(show({ title: 'Again', body: '' })).toBe(false)
    expect(startupNotices()).toHaveLength(1)
  })

  it('on a Mac leaves the one start-up notice it shares with the deadline notices', () => {
    const show = licenceDesktopNotifier(FakeNotification, 'darwin')
    show({ title: 'A', body: '' })
    FakeNotification.made[0].listeners.get('failed')?.()
    expect(startupNotices()).toEqual([{ level: 'info', message: NOTIFICATIONS_MISSING_NOTICE, at: expect.any(String) }])
    // Unsupported later in the run, or a deadline notice failing: still one.
    FakeNotification.supported = false
    expect(show({ title: 'B', body: '' })).toBe(false)
    notificationsMissing('darwin')
    expect(startupNotices()).toHaveLength(1)
  })

  it('on a Mac adds nothing when the deadline notices have already said it', () => {
    notificationsMissing('darwin')
    FakeNotification.supported = false
    expect(licenceDesktopNotifier(FakeNotification, 'darwin')({ title: 'A', body: '' })).toBe(false)
    expect(startupNotices()).toHaveLength(1)
  })

  it('on Windows makes exactly { title, body }, listens for the click alone, and leaves no start-up notice', () => {
    const show = licenceDesktopNotifier(FakeNotification, 'win32')
    let clicked = 0
    expect(show({ title: 'The licence ends in 12 days', body: 'Renew it.', onClick: () => (clicked += 1) })).toBe(true)
    expect(show({ title: 'No click', body: '' })).toBe(true)
    expect(FakeNotification.made.map((n) => n.options)).toStrictEqual([
      { title: 'The licence ends in 12 days', body: 'Renew it.' },
      { title: 'No click', body: '' }
    ])
    expect(FakeNotification.made.map((n) => [...n.listeners.keys()])).toEqual([['click'], []])
    FakeNotification.made[0].listeners.get('click')?.()
    expect(clicked).toBe(1)
    FakeNotification.supported = false
    expect(show({ title: 'C', body: '' })).toBe(false)
    expect(FakeNotification.made).toHaveLength(2)
    expect(startupNotices()).toEqual([])
  })

  it('on Windows makes exactly { title, body } whatever the severity (P9.76o)', () => {
    const show = licenceDesktopNotifier(FakeNotification, 'win32')
    for (const severity of ['danger', 'warning', 'info', 'success', undefined] as const) show({ title: 'T', body: 'B', severity })
    expect(FakeNotification.made.map((n) => n.options)).toStrictEqual(Array.from({ length: 5 }, () => ({ title: 'T', body: 'B' })))
  })
})
