/**
 * The closing controller built from the app's real parts (07 §53, P9.31 and P9.31a):
 * `buildAutoClose` on a real encrypted practice in a data folder on disk (the
 * backup domain's kit: the key file, a partner, the firm, two made-up
 * clients), with every handler registered behind the real `dispatch`, the
 * real jobs registry running stand-in jobs, pretend timers and a stand-in
 * desktop. The backup check runs today's daily step for real. One block
 * follows step 9's lease check into the controller's jobs (P9.51a), one a
 * network folder's strict lease let go and taken again (P9.55a); the last
 * pins that nothing imports the module yet.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { Channel } from '@shared/ipc/contract'
import type { Result } from '@shared/ipc/result'
import { recordChange, useAuditKey, verifyAuditChain } from '@main/access/audit'
import { networkAuditKeyFile, startAuditKey } from '@main/access/audit-key'
import { BACKUP_CHECK_FIRST_MS, BACKUP_FAILED_TITLE, BACKUP_OPENING_GAP_MS, CLOSE_AFTER_MS, OPENING_MESSAGES } from '@main/app/auto-close'
import { LEASE_SETTLE_MS, holdStrictLease, readLeaseLock, type DataLease, type HeldStrictLease, type StrictLeaseHolder } from '@main/app/lease'
import { createMemoryLogger } from '@main/app/logger'
import { backupEnvironment } from '@main/backup/environment'
import { AUTOMATIC_ACTOR, automaticBackupDue, backUp, backupOverview } from '@main/backup/service'
import { reopenDatabase, type Db } from '@main/db/connection'
import type { KeyProtector } from '@main/db/key-file'
import { setSetting } from '@main/db/settings'
import { clearSessionBindings } from '@main/ipc/context'
import { dispatch, type RegistryDeps } from '@main/ipc/registry'
import { clearJobs, registerJob, startJobs, type JobContext } from '@main/jobs'
import { decryptField, encryptField, fieldCrypto } from '@main/security/field-crypto'
import { BACKUP_OVERDUE_AFTER_MS, KEEP_OPEN_FILE, buildAutoClose, practiceDataAt, type AutoCloseBuild, type NetworkFolderBuild } from '@main/startup/auto-close'
import { TEST_PASSWORD, actorFor } from '../helpers/db'
import { registerAllForTest } from '../helpers/ipc'
import { cleanUp, fakePlatform, practice, scratch, type FakePlatform, type Practice } from './backup/helpers'

const ROOT = resolve(__dirname, '../..')
const KEPT = 'appearance.osTheme'
const OTHERS = ['compliance.deadlines', 'integrations.hmrcSync']
const FIRM = 'Alder & Birch LLP'
const PARTNER = actorFor('partner')
/** The window the tests call from. */
const WINDOW = 7
const DAY_MS = 24 * 60 * 60_000

const builds: AutoCloseBuild[] = []
const practices: Practice[] = []

/** Lets every promise chain started so far run to its end (setImmediate isn't pretend here). */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}

async function advance(ms: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  await settle()
}

/** Waits, in real time, for work on the disk (a backup) to finish. */
async function until(done: () => boolean, what: string): Promise<void> {
  const started = performance.now()
  while (!done()) {
    if (performance.now() - started > 15_000) throw new Error(`Timed out waiting for ${what}.`)
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  await settle()
}

/** Jobs in the real registry that only say whether they run. */
function standInJobs(): Set<string> {
  const running = new Set<string>()
  for (const name of [KEPT, ...OTHERS]) {
    registerJob({
      name,
      start() {
        running.add(name)
        return () => {
          running.delete(name)
        }
      }
    })
  }
  return running
}

beforeEach(() => {
  // Date is pretend too, from the real time: the opened copies' tidy at closing compares it with real files' times.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  registerAllForTest()
  clearSessionBindings()
})

afterEach(() => {
  for (const build of builds.splice(0)) {
    build.controller.quit()
    build.handle.close()
  }
  for (const p of practices.splice(0)) p.close()
  clearJobs()
  cleanUp()
  vi.useRealTimers()
})

interface Harness {
  p: Practice
  build: AutoCloseBuild
  log: ReturnType<typeof createMemoryLogger>
  platform: FakePlatform
  /** The stand-in jobs running now. */
  running: Set<string>
  /** The names each start of the jobs reported. */
  started: string[][]
  /** Write channels that changed rows without an audit entry. */
  unaudited: Channel[]
  call(channel: Channel, req?: unknown): Promise<Result<unknown>>
}

function harness(options: { network?: boolean; nobody?: boolean; practice?: Practice; strict?: NetworkFolderBuild } = {}): Harness {
  const p = options.practice ?? practice(undefined, { users: !options.nobody })
  if (!options.practice) practices.push(p)
  const platform = fakePlatform()
  clearJobs()
  const running = standInJobs()
  const log = createMemoryLogger()
  const started: string[][] = []
  const build = buildAutoClose({
    paths: { ...p.paths, kind: options.network ? 'network' : 'local' },
    db: p.db,
    log,
    emit: () => undefined,
    isReadOnly: () => false,
    onJobsStarted: (names) => started.push(names),
    ...(options.strict ? { network: options.strict } : {})
  })
  if (!build) throw new Error('The builder returned nothing without keep-open.')
  builds.push(build)
  const unaudited: Channel[] = []
  const deps: RegistryDeps = {
    getDb: () => build.handle,
    log: createMemoryLogger(),
    now: () => new Date(),
    emit: () => undefined,
    isReadOnly: () => false,
    onUnauditedWrite: (channel) => void unaudited.push(channel),
    gate: build.controller.gate
  }
  return { p, build, log, platform, running, started, unaudited, call: (channel, req) => dispatch(deps, WINDOW, channel, req) }
}

/** Starts the controller, which closes three seconds later: a person is on record and nobody is signed in. */
async function closedAtStart(h: Harness): Promise<void> {
  h.build.controller.start()
  await advance(CLOSE_AFTER_MS)
  expect(h.build.controller.state).toBe('closed')
}

const signIn = (h: Harness, password = TEST_PASSWORD): Promise<Result<unknown>> => h.call('auth.signIn', { username: PARTNER.username, password })

/** The practice database's own files in the data folder. */
const databaseFiles = (h: Harness): string[] => readdirSync(h.p.paths.root).filter((name) => name.startsWith('aeterna.db')).sort()

const lines = (h: Harness, text: string): string[] => h.log.lines.filter((line) => line.includes(text))

async function practiceData(h: Harness): Promise<unknown> {
  const status = await h.call('auth.status')
  if (!status.ok) throw new Error(status.error.message)
  return (status.data as { practiceData?: unknown }).practiceData
}

describe('the way back: keep-open', () => {
  it('with keep-open in the data folder builds nothing, logs one line and leaves the connection as it was', () => {
    const p = practice()
    practices.push(p)
    writeFileSync(join(p.paths.root, KEEP_OPEN_FILE), '')
    const log = createMemoryLogger()
    expect(buildAutoClose({ paths: p.paths, db: p.db, log })).toBeNull()
    expect(log.lines).toHaveLength(1)
    expect(log.lines[0]).toContain(join(p.paths.root, KEEP_OPEN_FILE))
    expect(log.lines[0]).toContain('stays open after the last sign-out, as before')
    expect(p.db.open).toBe(true)
    expect(p.db.prepare('SELECT count(*) AS n FROM clients').get()).toEqual({ n: 2 })
  })

  it('without it returns the handle over that connection and a controller not yet started', () => {
    const h = harness()
    expect(h.build.handle).not.toBe(h.p.db)
    expect(h.build.handle.prepare('SELECT name FROM firm').get()).toEqual({ name: FIRM })
    expect(h.build.controller.state).toBe('open')
    expect(h.running).toEqual(new Set())
    expect(h.log.lines).toEqual([])
  })
})

describe('closing after the last sign-out, and opening again', () => {
  it('signs in and out, and three seconds on the file is closed and the sign-in screen still has the firm’s name and the line', async () => {
    const h = harness()
    h.build.controller.start()
    expect(h.running).toEqual(new Set([KEPT]))
    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true, firmName: FIRM } })
    expect(h.running).toEqual(new Set([KEPT, ...OTHERS]))
    expect(h.started).toEqual([[KEPT], OTHERS])
    const out = await h.call('auth.signOut')
    expect(out).toMatchObject({ ok: true, data: { signedIn: false, firmName: FIRM } })
    expect(out.ok && (out.data as { practiceData?: unknown }).practiceData).toBeUndefined()

    await advance(CLOSE_AFTER_MS - 1)
    expect(h.build.controller.state).toBe('open')
    await advance(1)

    expect(h.build.controller.state).toBe('closed')
    expect(h.build.handle.open).toBe(false)
    expect(databaseFiles(h)).toEqual(['aeterna.db'])
    // stopJobs kept the theme listener; the field keys are forgotten.
    expect(h.running).toEqual(new Set([KEPT]))
    expect(() => fieldCrypto()).toThrow()
    const signedOut = { setupNeeded: false, signedIn: false, actor: null, firmName: FIRM, practiceData: { automaticBackup: 'on', lastAutomaticBackupAt: null } }
    expect(await h.call('auth.status')).toMatchObject({ ok: true, data: signedOut })
    expect(await h.call('auth.signOut')).toMatchObject({ ok: true, data: signedOut })
    expect(await h.call('dev.firstUser')).toEqual({ ok: true, data: { username: PARTNER.username, name: PARTNER.name } })
    expect(await h.call('appearance.get')).toMatchObject({ ok: true, data: { mode: expect.any(String) } })
    expect(h.build.controller.state).toBe('closed')
    expect(databaseFiles(h)).toEqual(['aeterna.db'])
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
    expect(h.unaudited).toEqual([])
  })

  it('opens for a wrong password, counts it and closes again; the right one reads a client made before and a value sealed before', async () => {
    const h = harness()
    const sealed = encryptField('Made-up reference 0001', 'tests.autoClose')
    await closedAtStart(h)
    expect(h.started).toEqual([[KEPT]])

    expect(await signIn(h, 'not the password')).toMatchObject({ ok: false, error: { code: 'invalid' } })
    expect(h.build.controller.state).toBe('open')
    expect(h.running).toEqual(new Set([KEPT]))
    await advance(CLOSE_AFTER_MS)
    expect(h.build.controller.state).toBe('closed')
    expect(databaseFiles(h)).toEqual(['aeterna.db'])

    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true, firmName: FIRM } })
    expect(h.build.controller.state).toBe('open')
    expect(h.running).toEqual(new Set([KEPT, ...OTHERS]))
    const page = await h.call('clients.list', {})
    if (!page.ok) throw new Error(page.error.message)
    expect((page.data as { rows: Array<{ name: string }> }).rows.map((r) => r.name)).toContain('Made Up Trading Ltd')
    expect(h.build.handle.prepare("SELECT count(*) AS n FROM sign_in_events WHERE outcome = 'wrong_password'").get()).toEqual({ n: 1 })
    expect(decryptField(sealed, 'tests.autoClose')).toBe('Made-up reference 0001')
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
  })

  it('opens again with the folder’s journal: WAL on a local folder, DELETE on a network root', async () => {
    for (const network of [false, true]) {
      const h = harness({ network })
      await closedAtStart(h)
      expect(await signIn(h)).toMatchObject({ ok: true })
      expect(h.build.handle.pragma('journal_mode', { simple: true })).toBe(network ? 'delete' : 'wal')
      h.build.controller.quit()
    }
  })

  it('refuses a call that needs a sign-in without opening, and opens nothing once quitting', async () => {
    const h = harness()
    await closedAtStart(h)
    expect(await h.call('clients.list', {})).toEqual({ ok: false, error: { code: 'unauthenticated', message: 'Sign in to carry on.' } })
    h.build.controller.quit()
    expect(await signIn(h)).toEqual({ ok: false, error: { code: 'unavailable', message: OPENING_MESSAGES.quitting } })
    expect(h.build.controller.state).toBe('closed')
    expect(databaseFiles(h)).toEqual(['aeterna.db'])
  })
})

describe('the jobs at start-up', () => {
  it('closing at start-up runs the theme job alone, through the close; the first sign-in starts the others once', async () => {
    const h = harness()
    h.build.controller.start()
    expect(h.running).toEqual(new Set([KEPT]))
    await advance(CLOSE_AFTER_MS)
    expect(h.build.controller.state).toBe('closed')
    expect(h.running).toEqual(new Set([KEPT]))
    expect(h.started).toEqual([[KEPT]])
    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(h.running).toEqual(new Set([KEPT, ...OTHERS]))
    expect(h.started).toEqual([[KEPT], OTHERS])
  })

  it('with nobody on record starts every job, as today, and never closes', async () => {
    const h = harness({ nobody: true })
    h.build.controller.start()
    expect(h.running).toEqual(new Set([KEPT, ...OTHERS]))
    expect(h.started).toEqual([[KEPT, ...OTHERS]])
    await advance(DAY_MS)
    expect(h.build.controller.state).toBe('open')
    expect(h.build.handle.open).toBe(true)
  })

  it('startJobs with names starts just those that aren’t running; without names, the rest once each', () => {
    clearJobs()
    const running = standInJobs()
    const p = practice()
    practices.push(p)
    const ctx = { db: p.db, log: createMemoryLogger(), now: () => new Date(), emit: () => undefined }
    expect(startJobs(ctx, [KEPT, 'not.a.job'])).toEqual([KEPT])
    expect(running).toEqual(new Set([KEPT]))
    expect(startJobs(ctx, [KEPT])).toEqual([])
    expect(startJobs(ctx, [])).toEqual([])
    expect(startJobs(ctx)).toEqual(OTHERS)
    expect(startJobs(ctx)).toEqual([])
    expect(running).toEqual(new Set([KEPT, ...OTHERS]))
  })
})

describe('step 9’s lease check in the controller’s jobs (P9.51a; 07 §58.2 item 5)', () => {
  /** A job in the real registry that writes down the `mayRun` of each context it is started with. */
  function capturing(): Array<JobContext['mayRun']> {
    const seen: Array<JobContext['mayRun']> = []
    registerJob({
      name: 'test.capture',
      start(ctx) {
        seen.push(ctx.mayRun)
      }
    })
    return seen
  }

  it('gives a job the controller starts the mayRun, at its first start and again after a close and a reopening', async () => {
    const h = harness({ network: true })
    const seen = capturing()
    const mayRun = (): boolean => true
    h.build.checkJobsWith(mayRun)
    await closedAtStart(h)
    expect(seen).toEqual([])

    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(seen).toEqual([mayRun])
    expect(await h.call('auth.signOut')).toMatchObject({ ok: true, data: { signedIn: false } })
    await advance(CLOSE_AFTER_MS)
    expect(h.build.controller.state).toBe('closed')

    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
    expect(seen).toEqual([mayRun, mayRun])
  })

  it('without it, the jobs’ context has no mayRun, as before', () => {
    const h = harness({ nobody: true })
    const seen = capturing()
    h.build.controller.start()
    expect(seen).toEqual([undefined])
  })
})

describe('a network folder’s strict lease, let go and taken again (P9.55a; 07 §58.2 item 6, §58.4)', () => {
  const HERE: StrictLeaseHolder = { pcId: '0A0A0A0A0A0A0A0A0A0A0A0A0A', pc: 'OFFICE-1', user: 'anna' }
  const THERE: StrictLeaseHolder = { pcId: '0B0B0B0B0B0B0B0B0B0B0B0B0B', pc: 'OFFICE-2', user: 'ben' }

  /** The strict lease as step 2 holds it, without the settle's wait. */
  const held = (root: string, self: StrictLeaseHolder): Promise<HeldStrictLease> =>
    holdStrictLease(root, { self, now: () => new Date(), confirmTakeOver: () => false, wait: async () => undefined })

  const lockHolder = (root: string): string | null => {
    const found = readLeaseLock(root)
    return found.state === 'lock' ? found.lock.pcId : null
  }

  it('lets the folder go three seconds after the last sign-out; another PC’s lock refuses a sign-in in §58.4’s words; once it is let go a sign-in takes it again', async () => {
    const p = practice()
    practices.push(p)
    const root = p.paths.root
    const lost: Array<DataLease | null> = []
    const strict: NetworkFolderBuild = {
      lease: await held(root, HERE),
      self: HERE,
      headFile: join(scratch('aeterna-pc-'), 'keys', 'accepted.json'),
      onLost: (holder) => void lost.push(holder)
    }
    const h = harness({ network: true, practice: p, strict })
    expect(h.build.lease?.held).toBe(true)
    expect(h.build.lease?.lock).toEqual(strict.lease.lock)

    await closedAtStart(h)
    expect(lockHolder(root)).toBeNull()
    expect(h.build.lease?.held).toBe(false)
    expect(h.build.lease?.check()).toBe('held')

    // Another PC takes the folder: a sign-in here is refused, and the data stays closed.
    const theirs = await held(root, THERE)
    const since = new Date(theirs.lease.since).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    expect(await signIn(h)).toEqual({
      ok: false,
      error: { code: 'unavailable', message: `The practice’s data is open on OFFICE-2 (ben) since ${since}. You can sign in here once it has been signed out there.` }
    })
    expect(h.build.controller.state).toBe('closed')
    expect(lockHolder(root)).toBe(THERE.pcId)

    // Once it is let go, a sign-in takes the folder again, after the read-back, and reads a client made before.
    theirs.release()
    const signing = signIn(h)
    await settle()
    await advance(LEASE_SETTLE_MS)
    expect(await signing).toMatchObject({ ok: true, data: { signedIn: true, firmName: FIRM } })
    expect(h.build.controller.state).toBe('open')
    expect(lockHolder(root)).toBe(HERE.pcId)
    expect(h.build.lease?.held).toBe(true)
    expect(h.build.lease?.lock.pcId).toBe(HERE.pcId)
    expect(h.build.lease?.lock).not.toEqual(strict.lease.lock)
    expect(h.build.handle.prepare("SELECT name FROM clients WHERE code = 'CL0001'").get()).toEqual({ name: 'Made Up Trading Ltd' })

    // And let go again three seconds after the next sign-out.
    await h.call('auth.signOut')
    await advance(CLOSE_AFTER_MS)
    expect(h.build.controller.state).toBe('closed')
    expect(lockHolder(root)).toBeNull()
    expect(lost).toEqual([])
  })

  it('without it the build’s lease is null and the folder’s lock isn’t touched', async () => {
    const h = harness({ network: true })
    expect(h.build.lease).toBeNull()
    await closedAtStart(h)
    expect(readLeaseLock(h.p.paths.root)).toEqual({ state: 'none' })
  })

  it('with the audit key file, a sign-in after another PC wrote starts this PC’s stretch; refused sign-ins write nothing (P9.55d)', async () => {
    onTestFinished(() => useAuditKey(null))
    const p = practice()
    practices.push(p)
    const root = p.paths.root
    // A made-up key store that seals nothing, and step 3's audit key on each PC, in its own PC folder.
    const store: KeyProtector = { available: () => true, protect: (plain) => Buffer.from(plain), unprotect: (sealed) => sealed.toString() }
    const startOn = (db: Db, self: StrictLeaseHolder, file: string): void =>
      void startAuditKey({ db, file, protector: store, now: new Date(), notice: () => {}, line: () => {}, network: { pc: { pcId: self.pcId, pc: self.pc }, newLease: true } })
    const auditKeyFile = networkAuditKeyFile(scratch('aeterna-pc-'), root)
    startOn(p.db, HERE, auditKeyFile)
    const headFile = join(scratch('aeterna-pc-'), 'keys', 'accepted.json')
    const h = harness({ network: true, practice: p, strict: { lease: await held(root, HERE), self: HERE, headFile, auditKeyFile, onLost: () => {} } })
    await closedAtStart(h)

    // The other PC takes the folder and writes a stretch of its own; a sign-in here meanwhile is refused.
    const theirs = await held(root, THERE)
    const other = reopenDatabase({ file: p.paths.database, key: p.key, journal: 'delete' })
    startOn(other, THERE, networkAuditKeyFile(scratch('aeterna-pc-'), root))
    recordChange(other, actorFor('staff'), { action: 'clients.update', entity: 'client', entityId: 1 })
    const entries = (): unknown => other.prepare('SELECT count(*) AS n FROM audit_log').get()
    expect(entries()).toEqual({ n: 3 })
    expect(await signIn(h)).toMatchObject({ ok: false, error: { code: 'unavailable' } })
    theirs.release()
    // This PC's app kept its key and stretches while the data was closed (the other PC ran in this process too).
    const kept = JSON.parse(readFileSync(auditKeyFile, 'utf8'))
    useAuditKey(Buffer.from(store.unprotect(Buffer.from(kept.wrappedKey, 'base64')), 'hex'), null, false, kept.stretches)

    const signInAfterTheLease = async (): Promise<Result<unknown>> => {
      const signing = signIn(h)
      await settle()
      await advance(LEASE_SETTLE_MS)
      return signing
    }
    // A switch-over that can't be written refuses the opening; older data than this PC has seen (P9.53) is refused too.
    other.exec("CREATE TRIGGER refuse_switch_over BEFORE INSERT ON audit_log WHEN NEW.action = 'audit.keyed' BEGIN SELECT RAISE(ABORT, 'refused'); END")
    expect(await signInAfterTheLease()).toEqual({ ok: false, error: { code: 'unavailable', message: OPENING_MESSAGES.other } })
    other.exec('DROP TRIGGER refuse_switch_over')
    const accepted = readFileSync(headFile, 'utf8')
    writeFileSync(headFile, JSON.stringify({ ...JSON.parse(accepted), id: 9, hash: 'f'.repeat(64) }))
    expect(await signInAfterTheLease()).toEqual({ ok: false, error: { code: 'unavailable', message: OPENING_MESSAGES.older } })
    writeFileSync(headFile, accepted)
    expect([entries(), h.build.controller.state, readLeaseLock(root)]).toEqual([{ n: 3 }, 'closed', { state: 'none' }])

    // Taken again: this PC's stretch follows the other PC's, its key file lists it, and the check here is ok.
    expect(await signInAfterTheLease()).toMatchObject({ ok: true, data: { signedIn: true } })
    other.close()
    const switchOvers = h.build.handle.prepare("SELECT id, after_json FROM audit_log WHERE action = 'audit.keyed' ORDER BY id").all() as Array<{ id: number; after_json: string }>
    expect(switchOvers.map((r) => [r.id, JSON.parse(r.after_json).pcId])).toEqual([[1, HERE.pcId], [2, THERE.pcId], [4, HERE.pcId]])
    expect(JSON.parse(readFileSync(auditKeyFile, 'utf8'))).toMatchObject({ keyedFromId: 4, stretches: [1, 4] })
    expect(verifyAuditChain(h.build.handle)).toMatchObject({ ok: true, otherStretches: [{ from: 2, to: 3, pc: THERE.pc }] })
    expect(lines(h, 'stretch of its audit log keyed from entry 4')).toHaveLength(1)
  })
})

describe('the automatic backup while closed', () => {
  it('makes the backup with today’s daily step, closes again, and the line then gives its time', async () => {
    const h = harness()
    await closedAtStart(h)
    expect(await practiceData(h)).toEqual({ automaticBackup: 'on', lastAutomaticBackupAt: null })

    // None has been made, so one is due: the first look opens the file for it.
    await advance(BACKUP_CHECK_FIRST_MS)
    expect(h.build.controller.state).toBe('open')
    await until(() => lines(h, 'The automatic backup was made').length > 0, 'the automatic backup')
    const made = h.build.handle.prepare("SELECT created_at, file_path FROM backups WHERE kind = 'automatic'").all() as Array<{ created_at: string; file_path: string }>
    expect(made).toHaveLength(1)
    expect(readdirSync(dirname(made[0]!.file_path))).toContain(made[0]!.file_path.slice(dirname(made[0]!.file_path).length + 1))
    expect(h.platform.notices).toEqual([])

    await advance(CLOSE_AFTER_MS)
    expect(h.build.controller.state).toBe('closed')
    expect(databaseFiles(h)).toEqual(['aeterna.db'])
    expect(await practiceData(h)).toEqual({ automaticBackup: 'on', lastAutomaticBackupAt: made[0]!.created_at })
    expect(lines(h, 'opened with nobody signed in')).toEqual([])
  })

  it('shows the desktop notice when the data can’t be opened for it, and the line turns to a warning over a day late', async () => {
    const h = harness()
    await closedAtStart(h)
    const keyFile = readFileSync(h.p.paths.keyFile)
    writeFileSync(h.p.paths.keyFile, 'not a key file')

    await advance(BACKUP_CHECK_FIRST_MS)
    const notice = { title: BACKUP_FAILED_TITLE, body: `${OPENING_MESSAGES.key} It is tried again in an hour.` }
    expect(h.platform.notices).toEqual([notice])
    expect(await practiceData(h)).toEqual({ automaticBackup: 'on', lastAutomaticBackupAt: null })

    await advance(BACKUP_OVERDUE_AFTER_MS)
    expect(h.platform.notices).toEqual(Array(BACKUP_OVERDUE_AFTER_MS / BACKUP_OPENING_GAP_MS + 1).fill(notice))
    expect(await practiceData(h)).toEqual({ automaticBackup: 'overdue', lastAutomaticBackupAt: null })
    expect(h.build.controller.state).toBe('closed')

    writeFileSync(h.p.paths.keyFile, keyFile)
    expect(await signIn(h)).toMatchObject({ ok: true, data: { signedIn: true } })
  })

  it('with automatic backups off says so, and opens nothing for them in a day', async () => {
    const h = harness()
    setSetting(h.p.db, 'backup', 'automatic', false)
    await closedAtStart(h)
    expect(await practiceData(h)).toEqual({ automaticBackup: 'off', lastAutomaticBackupAt: null })
    await advance(DAY_MS)
    expect(h.build.controller.state).toBe('closed')
    expect(lines(h, 'is open again')).toEqual([])
    expect(h.platform.notices).toEqual([])
  })
})

describe('the backup times', () => {
  it('automaticBackupDue gives the due time the overview shows and the last automatic backup’s time; a manual one changes neither', async () => {
    const p = practice()
    practices.push(p)
    const r = backupEnvironment(p.db)
    if (!r.ok) throw new Error(r.reason)
    const now = new Date()
    const sink = (): void => undefined
    expect(automaticBackupDue(p.db, now)).toEqual({ due: now, lastAutomaticAt: null })

    await backUp(p.db, r.env, { kind: 'automatic', actor: AUTOMATIC_ACTOR, note: null, now: () => now, sink })
    const { created_at: at } = p.db.prepare("SELECT created_at FROM backups WHERE kind = 'automatic'").get() as { created_at: string }
    const after = automaticBackupDue(p.db, now)
    expect(after.lastAutomaticAt).toBe(at)
    expect(after.due?.toISOString()).toBe(backupOverview(p.db, PARTNER, r.env, now).nextDue)
    expect(after.due!.getTime()).toBeGreaterThan(now.getTime())

    await backUp(p.db, r.env, { kind: 'manual', actor: PARTNER, note: null, now: () => new Date(now.getTime() + 60_000), sink })
    expect(automaticBackupDue(p.db, now)).toEqual(after)

    setSetting(p.db, 'backup', 'automatic', false)
    expect(automaticBackupDue(p.db, now)).toEqual({ due: null, lastAutomaticAt: at })
  })

  it('judges the line when it answers: off, on until the due time is a day past, then overdue', () => {
    const due = new Date('2026-11-16T12:30:00.000Z')
    const last = '2026-11-15T12:30:05.000Z'
    expect(practiceDataAt({ due: null, lastAutomaticAt: last }, due)).toEqual({ automaticBackup: 'off', lastAutomaticBackupAt: last })
    expect(practiceDataAt({ due: due.getTime(), lastAutomaticAt: last }, new Date(due.getTime() + DAY_MS))).toEqual({ automaticBackup: 'on', lastAutomaticBackupAt: last })
    expect(practiceDataAt({ due: due.getTime(), lastAutomaticAt: null }, new Date(due.getTime() + DAY_MS + 1))).toEqual({ automaticBackup: 'overdue', lastAutomaticBackupAt: null })
  })
})

// ── Nothing imports it yet ───────────────────────────────────────────────────

const MODULE = 'src/main/startup/auto-close'

/** Every .ts and .tsx file under a folder of the repository, as a path from its root with forward slashes. */
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`
    if (e.isDirectory()) return sources(path)
    return /\.tsx?$/.test(e.name) && !e.name.endsWith('.d.ts') ? [path] : []
  })
}

/** The module a specifier names, as a path from the repository's root without its extension; null for a package. */
function moduleOf(fromFile: string, specifier: string): string | null {
  const aliases: ReadonlyArray<readonly [string, string]> = [
    ['@main/', 'src/main/'],
    ['@shared/', 'src/shared/'],
    ['@renderer/', 'src/renderer/src/']
  ]
  const alias = aliases.find(([prefix]) => specifier.startsWith(prefix))
  let path: string
  if (alias) path = alias[1] + specifier.slice(alias[0].length)
  else if (specifier.startsWith('.')) path = relative(ROOT, resolve(ROOT, dirname(fromFile), specifier)).split(sep).join('/')
  else return null
  return path.replace(/\.(?:[cm]?[jt]sx?)$/, '')
}

describe('who uses it', () => {
  it('is imported by start-up alone (P9.32 switches it on)', () => {
    const files = sources('src')
    expect(files).toContain(`${MODULE}.ts`)
    expect(moduleOf('src/main/index.ts', './startup/auto-close')).toBe(MODULE)
    const importers = files.filter((file) =>
      ts
        .preProcessFile(readFileSync(join(ROOT, file), 'utf8'), true, true)
        .importedFiles.some((f) => moduleOf(file, f.fileName) === MODULE)
    )
    expect(importers).toEqual(['src/main/index.ts'])
  })
})
