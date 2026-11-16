import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hostSyncProbe } from '@main/app/sync-folders'
import type { KeyProtector } from '@main/db/key-file'
import { guardDataRoot, hostSyncGuardDeps, isConflictCopy, type GuardDecision, type GuardInput, type SecondPcSign, type SyncGuardDeps } from '@main/startup/sync-guard'

type Dependency = 'realPath' | 'readText' | 'registryRoots' | 'listDir' | 'available' | 'unprotect'

/** Every function the guard may call: each only reads. */
const READS: readonly Dependency[] = ['realPath', 'readText', 'registryRoots', 'listDir', 'available', 'unprotect']

interface FakePc {
  platform?: NodeJS.Platform
  home?: string
  env?: Record<string, string>
  /** Folders that are there; their parent folders are there too. */
  folders?: string[]
  /** Files and their text, at their real places. */
  files?: Record<string, string>
  /** A link (junction or symbolic link) and the folder it points at. */
  links?: Record<string, string>
  /** What the registry reader returns. */
  registry?: string[]
  /** The OS key store; the fake one of PC-A unless given. */
  keyStore?: KeyProtector | null
  /** A dependency made to throw. */
  broken?: Dependency
}

interface Fake {
  deps: SyncGuardDeps
  /** Every call to a dependency, in order. */
  calls: { fn: Dependency; path?: string }[]
  count: (fn: Dependency) => number
}

const KEY = 'ab'.repeat(32)
const SEALED_HERE = 'sealed-on-PC-A:'

/** PC-A's key store: it opens only what it sealed, and throws for anything sealed elsewhere, as DPAPI does. */
function keyStoreOfPcA(): KeyProtector {
  return {
    available: () => true,
    protect: (plain) => Buffer.from(`${SEALED_HERE}${plain}`),
    unprotect: (sealed) => {
      const text = sealed.toString('utf8')
      if (!text.startsWith(SEALED_HERE)) throw new Error('The data was sealed by another account or PC.')
      return text.slice(SEALED_HERE.length)
    }
  }
}

const wrappedKeyFile = (sealedBy: string): string =>
  JSON.stringify({ version: 2, wrappedKey: Buffer.from(`sealed-on-${sealedBy}:${KEY}`).toString('base64'), createdAt: '2026-11-01T09:00:00.000Z' })
const plainKeyFile = JSON.stringify({ version: 1, key: KEY, createdAt: '2026-11-01T09:00:00.000Z' })
const leaseOf = (pc: string, heartbeat = '2026-11-15T17:02:00.000Z'): string =>
  JSON.stringify({ version: 1, pc, user: pc === 'PC-A' ? 'jane' : 'sam', since: '2026-11-15T09:12:00.000Z', heartbeat })

/** A PC on paper: no disk is touched, and every call to a dependency is recorded. */
function fakePc(pc: FakePc = {}): Fake {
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
  const entries = [...(pc.folders ?? []), ...Object.keys(files)]
  const follow = (q: string): string => {
    let at = p.normalize(q)
    for (let hop = 0; hop < 10; hop++) {
      const link = Object.keys(links).find((l) => within(at, l))
      if (!link) break
      at = p.join(links[link], at.slice(p.normalize(link).length))
    }
    return at
  }
  const exists = (real: string): boolean => entries.some((e) => within(e, real))
  const calls: Fake['calls'] = []
  const call = (fn: Dependency, path?: string): void => {
    calls.push(path === undefined ? { fn } : { fn, path })
    if (pc.broken === fn) throw new Error(`${fn} broke`)
  }
  const store = pc.keyStore === undefined ? keyStoreOfPcA() : pc.keyStore
  const keyStore: KeyProtector | null = store && {
    available: () => {
      call('available')
      return store.available()
    },
    protect: (plain) => store.protect(plain),
    unprotect: (sealed) => {
      call('unprotect')
      return store.unprotect(sealed)
    }
  }
  const deps: SyncGuardDeps = {
    probe: {
      platform,
      home: pc.home ?? (platform === 'win32' ? 'C:\\Users\\a' : platform === 'darwin' ? '/Users/a' : '/home/a'),
      env: pc.env ?? {},
      realPath: (q) => {
        call('realPath', q)
        const real = follow(q)
        return exists(real) ? real : null
      },
      readText: (q) => {
        call('readText', q)
        const real = follow(q)
        const key = Object.keys(files).find((f) => fold(p.normalize(f)) === fold(real))
        return key === undefined ? null : files[key]
      },
      registryRoots: () => {
        call('registryRoots')
        return pc.registry ?? []
      }
    },
    listDir: (q) => {
      call('listDir', q)
      const real = follow(q)
      if (!exists(real)) return null
      const names = new Map<string, string>()
      for (const e of [...entries, ...Object.keys(links)]) {
        const n = p.normalize(e)
        if (!fold(n).startsWith(fold(real).replace(/[\\/]+$/, '') + p.sep)) continue
        const name = n.slice(real.replace(/[\\/]+$/, '').length + 1).split(p.sep)[0]
        if (name && !names.has(fold(name))) names.set(fold(name), name)
      }
      return [...names.values()]
    },
    keyStore
  }
  return { deps, calls, count: (fn) => calls.filter((c) => c.fn === fn).length }
}

const SELF = { pc: 'PC-A', user: 'jane' }
const WIN_STANDARD = 'C:\\Users\\a\\AppData\\Roaming\\AETERNA CRM'
const MAC_STANDARD = '/Users/a/Library/Application Support/AETERNA CRM'
const ONEDRIVE = 'C:\\Users\\a\\OneDrive - Firm'
const SHAREPOINT = 'C:\\Users\\a\\Firm Ltd\\Clients - Documents'
const WIN_ENV = { OneDrive: ONEDRIVE, OneDriveCommercial: ONEDRIVE, APPDATA: 'C:\\Users\\a\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }
/** The standard folder on a PC whose AppData folder is redirected into OneDrive. */
const STANDARD_IN_ONEDRIVE = `${ONEDRIVE}\\AppData\\Roaming\\AETERNA CRM`

function input(root: string, standardRoot = WIN_STANDARD, enabled = true): GuardInput {
  return { enabled, root, standardRoot, self: SELF }
}

/** A practice in `dir`, opened last by PC-A: the database, PC-A's key file and lease, and whatever `extra` adds. */
function practice(dir: string, extra: Record<string, string> = {}, sep = '\\'): Record<string, string> {
  const files: Record<string, string> = {
    [`${dir}${sep}aeterna.db`]: 'SQLite format 3',
    [`${dir}${sep}database-key.json`]: wrappedKeyFile('PC-A'),
    [`${dir}${sep}data-lease.json`]: leaseOf('PC-A')
  }
  for (const [name, text] of Object.entries(extra)) files[`${dir}${sep}${name}`] = text
  return files
}

/** A Windows PC with OneDrive (the firm's), a SharePoint library it syncs, Dropbox and a second drive. */
function windowsPc(extra: FakePc = {}): Fake {
  return fakePc({
    platform: 'win32',
    env: WIN_ENV,
    folders: ['C:\\Users\\a\\AppData\\Local', `${ONEDRIVE}\\Practice`, `${SHAREPOINT}\\Practice`, 'C:\\Users\\a\\Dropbox', 'D:\\Data'],
    registry: [SHAREPOINT, ONEDRIVE],
    ...extra
  })
}

function expectOnlyReads(fake: Fake): void {
  for (const c of fake.calls) expect(READS, `${c.fn} ${c.path ?? ''}`).toContain(c.fn)
}

const stopped = (d: GuardDecision): string => `${d.action}/${d.reason}`

describe('guardDataRoot: the switch', () => {
  it('with the switch off, proceeds and calls no dependency, even for a folder it would stop', () => {
    const fake = windowsPc({ files: practice(`${ONEDRIVE}\\Practice`, { 'data-lease.json': leaseOf('PC-B') }) })
    expect(guardDataRoot(input(`${ONEDRIVE}\\Practice`, WIN_STANDARD, false), fake.deps)).toEqual({ action: 'proceed', reason: 'off', message: null, facts: null, problems: [] })
    expect(fake.calls).toEqual([])
  })
})

describe('guardDataRoot: one test per row of 07 §40.3', () => {
  it('row 1: the standard folder, reached without a link and in no sync folder, carries on without reading the registry or the folder', () => {
    const fake = windowsPc({ files: practice(WIN_STANDARD) })
    expect(guardDataRoot(input(WIN_STANDARD), fake.deps)).toEqual({ action: 'proceed', reason: 'not-synced', message: null, facts: null, problems: [] })
    expect(fake.count('registryRoots')).toBe(0)
    expect(fake.count('listDir')).toBe(0)
    expect(fake.count('available') + fake.count('unprotect')).toBe(0)
    // Its first run, before the folder exists, and on a Mac.
    const first = windowsPc({ folders: ['C:\\Users\\a\\AppData\\Roaming'] })
    expect(stopped(guardDataRoot(input(WIN_STANDARD), first.deps))).toBe('proceed/not-synced')
    expect(first.count('registryRoots')).toBe(0)
    const mac = fakePc({ platform: 'darwin', files: practice(MAC_STANDARD, {}, '/') })
    expect(stopped(guardDataRoot(input(MAC_STANDARD, MAC_STANDARD), mac.deps))).toBe('proceed/not-synced')
    expect(mac.count('registryRoots')).toBe(0)
  })

  it('row 2: the standard folder inside a sync folder, with no link and no sign of a second PC, carries on with a warning', () => {
    const fake = windowsPc({
      files: practice(STANDARD_IN_ONEDRIVE, {
        // Its own copies and set-asides, and its own note, are not signs of another PC.
        'aeterna-pre-upgrade-20261115-170200.db': 'SQLite format 3',
        'aeterna.db.damaged-2026-11-01T09-00-00-000Z': 'SQLite format 3',
        'aeterna.before-restore-20261101-090000.db': 'SQLite format 3',
        'database-key.json.before-restore-20261101-090000': plainKeyFile,
        'AETERNA CRM copied to PC-A.txt': 'This practice was copied to PC-A.'
      })
    })
    const decision = guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), fake.deps)
    expect(decision).toEqual({
      action: 'warn',
      reason: 'standard-in-sync-folder',
      message: 'This PC’s data folder is inside OneDrive. Keep AETERNA CRM to this one PC until it is moved.',
      facts: {
        root: STANDARD_IN_ONEDRIVE,
        standard: true,
        program: 'OneDrive',
        syncRoot: ONEDRIVE,
        realPath: STANDARD_IN_ONEDRIVE,
        link: null,
        holdsPractice: true,
        lastUse: { pc: 'PC-A', user: 'jane', at: '2026-11-15T17:02:00.000Z' },
        secondPc: []
      },
      problems: []
    })
    // Reached without a link, the standard folder is never given the deep check.
    expect(fake.count('registryRoots')).toBe(0)
    expect(fake.count('unprotect')).toBe(1)
    // A plain key file, and no key store at all with it, are no sign either.
    const plain = windowsPc({ keyStore: null, files: practice(STANDARD_IN_ONEDRIVE, { 'database-key.json': plainKeyFile }) })
    expect(stopped(guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), plain.deps))).toBe('warn/standard-in-sync-folder')
    // Nor is an empty folder on its first run.
    const first = windowsPc()
    expect(guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), first.deps)).toMatchObject({ action: 'warn', facts: { holdsPractice: false, lastUse: null, secondPc: [] } })
  })

  const signs: { what: string; files?: Record<string, string>; keyStore?: KeyProtector | null; sign: SecondPcSign; says: string }[] = [
    {
      what: 'a lease naming another PC',
      files: { 'data-lease.json': leaseOf('PC-B') },
      sign: { kind: 'lease', pc: 'PC-B', user: 'sam', at: '2026-11-15T17:02:00.000Z' },
      says: 'PC-B had it open at'
    },
    {
      what: 'a stale lease naming another PC',
      files: { 'data-lease.json': leaseOf('PC-B', '2026-10-01T08:00:00.000Z') },
      sign: { kind: 'lease', pc: 'PC-B', user: 'sam', at: '2026-10-01T08:00:00.000Z' },
      says: 'PC-B had it open at'
    },
    {
      what: 'a key file the key store cannot open',
      files: { 'database-key.json': wrappedKeyFile('PC-B') },
      sign: { kind: 'key-file', file: 'database-key.json', why: 'locked' },
      says: 'its key file was protected on another PC or Windows account'
    },
    {
      what: 'a wrapped key file on a PC with no key store',
      keyStore: null,
      sign: { kind: 'key-file', file: 'database-key.json', why: 'locked' },
      says: 'its key file was protected on another PC or Windows account'
    },
    {
      what: 'a key file that cannot be read at all',
      files: { 'database-key.json': '{ "version": 2, "wrappedKey": ' },
      sign: { kind: 'key-file', file: 'database-key.json', why: 'unreadable' },
      says: 'its key file can’t be read'
    },
    {
      what: "OneDrive's conflict copy of the database",
      files: { 'aeterna-PC-B.db': 'SQLite format 3' },
      sign: { kind: 'conflict-copy', file: 'aeterna-PC-B.db' },
      says: 'OneDrive has kept a second copy, aeterna-PC-B.db'
    },
    { what: "Dropbox's conflict copy", files: { "aeterna (PC-B's conflicted copy 2026-11-16).db": 'x' }, sign: { kind: 'conflict-copy', file: "aeterna (PC-B's conflicted copy 2026-11-16).db" }, says: 'second copy' },
    { what: "Google Drive's conflict copy", files: { 'aeterna (1).db': 'x' }, sign: { kind: 'conflict-copy', file: 'aeterna (1).db' }, says: 'second copy' },
    { what: "iCloud Drive's conflict copy", files: { 'aeterna 2.db': 'x' }, sign: { kind: 'conflict-copy', file: 'aeterna 2.db' }, says: 'second copy' },
    { what: "a conflict copy of the database's log", files: { 'aeterna-PC-B.db-wal': 'x' }, sign: { kind: 'conflict-copy', file: 'aeterna-PC-B.db-wal' }, says: 'second copy' },
    { what: 'a conflict copy of the key file', files: { 'database-key-PC-B.json': plainKeyFile }, sign: { kind: 'conflict-copy', file: 'database-key-PC-B.json' }, says: 'second copy' },
    { what: 'a conflict copy of the lease', files: { 'data-lease (1).json': leaseOf('PC-A') }, sign: { kind: 'conflict-copy', file: 'data-lease (1).json' }, says: 'second copy' },
    {
      what: "another PC's note",
      files: { 'AETERNA CRM copied to PC-B.txt': 'This practice was copied to PC-B on 15/11/2026. That copy is the working one.' },
      sign: { kind: 'note', pc: 'PC-B', file: 'AETERNA CRM copied to PC-B.txt' },
      says: 'a note says the practice was copied to PC-B'
    }
  ]

  for (const s of signs) {
    it(`row 3: the same, with a sign of a second PC (${s.what}), stops`, () => {
      const fake = windowsPc({ keyStore: s.keyStore, files: practice(STANDARD_IN_ONEDRIVE, s.files) })
      const decision = guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), fake.deps)
      expect(decision).toMatchObject({ action: 'stop', reason: 'second-pc', facts: { standard: true, link: null, program: 'OneDrive', secondPc: [s.sign] }, problems: [] })
      expect(decision.message).toContain(`This PC’s data folder (${STANDARD_IN_ONEDRIVE}) is inside OneDrive, and another PC has used it: `)
      expect(decision.message).toContain(s.says)
      expect(decision.message).toContain('AETERNA CRM does not keep its working data in a synced folder.')
      expectOnlyReads(fake)
    })
  }

  it('row 3: names every sign it finds', () => {
    const fake = windowsPc({ files: practice(STANDARD_IN_ONEDRIVE, { 'data-lease.json': leaseOf('PC-B'), 'aeterna-PC-B.db': 'x', 'AETERNA CRM copied to PC-C.txt': '' }) })
    const decision = guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), fake.deps)
    expect(decision.facts?.secondPc.map((s) => s.kind).sort()).toEqual(['conflict-copy', 'lease', 'note'])
  })

  it('row 4: the data folder is a link into a sync folder: stops, saying where the link is', () => {
    const target = `${ONEDRIVE}\\AETERNA CRM`
    const itself = windowsPc({ links: { [WIN_STANDARD]: target }, files: practice(target) })
    const decision = guardDataRoot(input(WIN_STANDARD), itself.deps)
    expect(decision).toMatchObject({
      action: 'stop',
      reason: 'link',
      message: `AETERNA CRM’s data folder on this PC is a link into OneDrive (${target}). Two PCs using it would damage the practice’s data.`,
      facts: { root: WIN_STANDARD, standard: true, program: 'OneDrive', realPath: target, link: 'data-folder', holdsPractice: true },
      problems: []
    })
    // Reached through a link, even the standard folder gets the deep check.
    expect(itself.count('registryRoots')).toBe(1)

    // A link higher up: the whole Roaming folder is in OneDrive.
    const higher = windowsPc({ links: { 'C:\\Users\\a\\AppData\\Roaming': `${ONEDRIVE}\\Roaming` }, folders: [`${ONEDRIVE}\\Roaming\\AETERNA CRM`] })
    expect(guardDataRoot(input(WIN_STANDARD), higher.deps)).toMatchObject({ action: 'stop', reason: 'link', facts: { link: 'higher-up', realPath: `${ONEDRIVE}\\Roaming\\AETERNA CRM` } })

    // A link into a SharePoint library, which only the registry reports.
    const library = windowsPc({ links: { [WIN_STANDARD]: `${SHAREPOINT}\\Practice` } })
    expect(guardDataRoot(input(WIN_STANDARD), library.deps)).toMatchObject({ action: 'stop', reason: 'link', facts: { program: 'OneDrive', syncRoot: SHAREPOINT, link: 'data-folder' } })

    // A link from a folder the pointer names, and on a Mac into iCloud Drive.
    const pointed = windowsPc({ links: { 'D:\\Data\\AETERNA CRM': `${ONEDRIVE}\\Practice` } })
    expect(guardDataRoot(input('D:\\Data\\AETERNA CRM'), pointed.deps)).toMatchObject({ action: 'stop', reason: 'link', facts: { standard: false, link: 'data-folder' } })
    const icloud = '/Users/a/Library/Mobile Documents/com~apple~CloudDocs/AETERNA CRM'
    const mac = fakePc({ platform: 'darwin', links: { [MAC_STANDARD]: icloud }, folders: [icloud] })
    expect(guardDataRoot(input(MAC_STANDARD, MAC_STANDARD), mac.deps)).toMatchObject({ action: 'stop', reason: 'link', facts: { program: 'iCloud Drive', link: 'data-folder' } })

    // A link to a folder no sync program keeps is not the guard's business.
    const elsewhere = windowsPc({ links: { [WIN_STANDARD]: 'D:\\Data\\AETERNA CRM' }, folders: ['D:\\Data\\AETERNA CRM'] })
    expect(stopped(guardDataRoot(input(WIN_STANDARD), elsewhere.deps))).toBe('proceed/not-synced')
  })

  it('row 5: the pointer names a sync folder that holds no database: stops, and creates nothing there', () => {
    const fake = windowsPc()
    const root = `${ONEDRIVE}\\Practice`
    expect(guardDataRoot(input(root), fake.deps)).toEqual({
      action: 'stop',
      reason: 'synced-folder',
      message: `The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`,
      facts: { root, standard: false, program: 'OneDrive', syncRoot: ONEDRIVE, realPath: root, link: null, holdsPractice: false, lastUse: null, secondPc: [] },
      problems: []
    })
    // A folder not made yet is judged all the same, and a SharePoint library through the deep check.
    expect(guardDataRoot(input('C:\\Users\\a\\Dropbox\\AETERNA CRM\\data'), fake.deps)).toMatchObject({ action: 'stop', reason: 'synced-folder', facts: { program: 'Dropbox' } })
    expect(guardDataRoot(input(`${SHAREPOINT}\\Practice`), fake.deps)).toMatchObject({ action: 'stop', reason: 'synced-folder', facts: { syncRoot: SHAREPOINT } })
    expectOnlyReads(fake)
  })

  it('row 6: the pointer names a sync folder that holds a practice: stops, with the PC and time of the last use', () => {
    const root = `${ONEDRIVE}\\Practice`
    const heartbeat = '2026-11-15T17:02:00.000Z'
    const fake = windowsPc({ files: practice(root, { 'data-lease.json': leaseOf('PC-B', heartbeat) }) })
    const decision = guardDataRoot(input(root), fake.deps)
    const at = new Date(heartbeat)
    const when = `${at.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} on ${at.toLocaleDateString('en-GB')}`
    expect(decision).toMatchObject({
      action: 'stop',
      reason: 'synced-practice',
      message: `The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder. It was last used on PC-B at ${when}.`,
      facts: { standard: false, holdsPractice: true, lastUse: { pc: 'PC-B', user: 'sam', at: heartbeat }, secondPc: [{ kind: 'lease', pc: 'PC-B' }] },
      problems: []
    })
    // Without a lease there is no last use to give; a write-ahead log alone is a practice too.
    const quiet = windowsPc({ files: { [`${root}\\aeterna.db-wal`]: 'x' } })
    expect(guardDataRoot(input(root), quiet.deps)).toMatchObject({
      reason: 'synced-practice',
      message: `The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`,
      facts: { holdsPractice: true, lastUse: null }
    })
    expectOnlyReads(fake)
  })

  it('a folder the pointer names in no sync folder carries on, after the deep check', () => {
    const fake = windowsPc({ files: practice('D:\\Data\\AETERNA CRM') })
    expect(guardDataRoot(input('D:\\Data\\AETERNA CRM'), fake.deps)).toEqual({ action: 'proceed', reason: 'not-synced', message: null, facts: null, problems: [] })
    expect(fake.count('registryRoots')).toBe(1)
    expect(fake.count('listDir')).toBe(0)
  })

  it('a network folder is never judged, and nothing on the PC is asked', () => {
    const fake = windowsPc()
    expect(stopped(guardDataRoot(input('\\\\office-nas\\practice\\AETERNA CRM'), fake.deps))).toBe('proceed/not-synced')
    expect(fake.calls).toEqual([])
  })
})

describe('guardDataRoot: a fault in the guard never stops a healthy PC', () => {
  for (const broken of ['realPath', 'readText', 'listDir', 'available'] as const) {
    it(`with ${broken} made to throw, proceeds with the error in problems`, () => {
      const fake = windowsPc({ broken, files: practice(STANDARD_IN_ONEDRIVE, { 'data-lease.json': leaseOf('PC-B') }) })
      expect(guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), fake.deps)).toEqual({
        action: 'proceed',
        reason: 'guard-failed',
        message: null,
        facts: null,
        problems: [new Error(`${broken} broke`)]
      })
      expect(fake.count(broken)).toBe(1)
    })
  }

  it('with the registry reader made to throw, proceeds with the error in problems', () => {
    const fake = windowsPc({ broken: 'registryRoots' })
    expect(guardDataRoot(input(`${ONEDRIVE}\\Practice`), fake.deps)).toMatchObject({ action: 'proceed', reason: 'guard-failed', facts: null, problems: [new Error('registryRoots broke')] })
  })

  it('takes a key store that cannot open the key file as its answer, not as a fault', () => {
    const fake = windowsPc({ broken: 'unprotect', files: practice(STANDARD_IN_ONEDRIVE) })
    expect(guardDataRoot(input(STANDARD_IN_ONEDRIVE, STANDARD_IN_ONEDRIVE), fake.deps)).toMatchObject({
      action: 'stop',
      reason: 'second-pc',
      facts: { secondPc: [{ kind: 'key-file', why: 'locked' }] }
    })
  })
})

describe('conflict copies', () => {
  it('knows the names the sync programs give, and not the copies start-up makes itself', () => {
    for (const name of ['aeterna-PC-B.db', 'aeterna (1).db', 'aeterna 2.db', "aeterna (PC-B's conflicted copy 2026-11-16).db", 'AETERNA-pc-b.DB', 'aeterna-PC-B.db-shm', 'audit-key-PC-B.json', 'database-key (1).json']) {
      expect(isConflictCopy(name), name).toBe(true)
    }
    for (const name of [
      'aeterna.db',
      'aeterna.db-wal',
      'aeterna.db-shm',
      'aeterna-pre-upgrade-20261115-170200.db',
      'aeterna.db.damaged-2026-11-01T09-00-00-000Z',
      'aeterna.restore-failed-20261101-090000.db',
      'database-key.json',
      'database-key.json.before-restore-20261101-090000',
      'data-lease.json',
      'data-location.json',
      'aeternal.db',
      'documents'
    ]) {
      expect(isConflictCopy(name), name).toBe(false)
    }
  })
})

describe('the guard on a real disk', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  /** Every file under `dir` with its size, time and digest, to show that nothing changed. */
  function snapshot(dir: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const name of readdirSync(dir, { recursive: true }) as string[]) {
      const file = join(dir, name)
      const st = statSync(file)
      out[name] = st.isDirectory() ? `dir ${st.mtimeMs}` : `${st.size} ${st.mtimeMs} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`
    }
    return out
  }

  it("stops at a practice in a Dropbox folder, reading only: the folder's files are as they were", () => {
    const home = realpathSync(mkdtempSync(join(tmpdir(), 'aeterna-guard-')))
    dirs.push(home)
    const root = join(home, 'Dropbox', 'AETERNA CRM')
    mkdirSync(join(root, 'documents'), { recursive: true })
    writeFileSync(join(root, 'aeterna.db'), 'SQLite format 3')
    writeFileSync(join(root, 'aeterna-PC-B.db'), 'SQLite format 3')
    writeFileSync(join(root, 'data-lease.json'), leaseOf('PC-B'))
    writeFileSync(join(root, 'database-key.json'), wrappedKeyFile('PC-B'))
    const before = snapshot(home)
    const deps = hostSyncGuardDeps(keyStoreOfPcA())
    const decision = guardDataRoot(input(root, join(home, 'standard')), { ...deps, probe: { ...hostSyncProbe(), home, env: {} } })
    expect(decision).toMatchObject({ action: 'stop', reason: 'synced-practice', facts: { program: 'Dropbox', holdsPractice: true, link: null } })
    expect(decision.facts?.secondPc.map((s) => s.kind).sort()).toEqual(['conflict-copy', 'key-file', 'lease'])
    expect(snapshot(home)).toEqual(before)
    // A folder that isn't there is listed as nothing, not as a fault.
    expect(deps.listDir(join(home, 'not-there'))).toBeNull()
    expect(deps.listDir(root)?.sort()).toEqual(['aeterna-PC-B.db', 'aeterna.db', 'data-lease.json', 'database-key.json', 'documents'])
  })
})
