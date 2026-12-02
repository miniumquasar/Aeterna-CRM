import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, resolve, win32 } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { hostSyncProbe } from '@main/app/sync-folders'
import type { KeyProtector } from '@main/db/key-file'
import { StartupRunner } from '@main/startup/steps'
import {
  guardDataRoot,
  hostGuardFiles,
  hostGuardHost,
  hostSyncGuardDeps,
  isConflictCopy,
  messageBoxQuestion,
  runSyncGuard,
  SYNC_ROOTS_IGNORED_WARNING,
  type GuardChoice,
  type GuardDecision,
  type GuardInput,
  type GuardMessageBox,
  type GuardQuestion,
  type SecondPcSign,
  type SyncGuardDeps,
  type SyncGuardOutcome
} from '@main/startup/sync-guard'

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
  /** Where a path really is, its links followed; no dependency is called. */
  whereIs: (path: string) => string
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
  return { deps, calls, count: (fn) => calls.filter((c) => c.fn === fn).length, whereIs: follow }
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

  it('a pointer to a mapped network drive, which resolves to its share, carries on', () => {
    // On a mapped drive realpathSync.native answers with the UNC path of the share behind the letter.
    const fake = windowsPc({ links: { 'Z:\\': '\\\\server\\share' }, folders: ['\\\\server\\share\\AETERNA CRM'] })
    expect(fake.deps.probe.realPath('Z:\\AETERNA CRM')).toBe('\\\\server\\share\\AETERNA CRM')
    expect(stopped(guardDataRoot(input('Z:\\AETERNA CRM'), fake.deps))).toBe('proceed/not-synced')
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
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-guard-')))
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

// ─── runSyncGuard: start-up step 2 acts on the answer (P9.6) ──────────────

const APPDATA = 'C:\\Users\\a\\AppData\\Roaming'
const POINTER = `${WIN_STANDARD}\\data-location.json`
const NOW = new Date('2026-11-16T19:16:28.000Z')
const ASIDE = `${POINTER}.set-aside-20261116-191628`
const STANDARD_LOG = `${WIN_STANDARD}\\logs\\startup.log`
/** This PC's local folder (WIN_ENV's LOCALAPPDATA), where a stop is logged when the standard folder can't hold its log (P9.10b). */
const LOCAL = 'C:\\Users\\a\\AppData\\Local\\AETERNA CRM'
const LOCAL_LOG = `${LOCAL}\\logs\\startup.log`
const QUIT_SAYS = 'Quit closes AETERNA CRM and changes nothing.'

type Step = 'host' | 'readPointer' | 'exists' | 'rename' | 'removeLink' | 'attachLog' | 'ask' | 'notice' | 'restart' | 'quit' | 'line'

interface RunOptions {
  pc?: Fake
  enabled?: boolean
  appData?: string
  env?: Record<string, string>
  packaged?: boolean
  /** The folder the pointer names. */
  pointer?: string
  answer?: GuardChoice
  /** Names already taken beside the pointer. */
  taken?: string[]
  broken?: Step
}

interface Ran {
  outcome: SyncGuardOutcome
  pc: Fake
  /** Every call the guard made outside the decision's reads, in order (log lines apart). */
  steps: { step: Step; path?: string; to?: string }[]
  questions: GuardQuestion[]
  notices: { level: string; message: string }[]
  lines: string[]
  /** What the guard made on the disk: a renamed file's new name, the log's folder and file. */
  created: string[]
}

/** Runs the guard against a PC on paper, recording every call. */
async function runGuard(o: RunOptions = {}): Promise<Ran> {
  const pc = o.pc ?? windowsPc()
  const ran: Omit<Ran, 'outcome'> = { pc, steps: [], questions: [], notices: [], lines: [], created: [] }
  const step = (s: Step, detail: { path?: string; to?: string } = {}): void => {
    ran.steps.push({ step: s, ...detail })
    if (o.broken === s) throw new Error(`${s} broke`)
  }
  const outcome = await runSyncGuard({
    enabled: o.enabled ?? true,
    appData: o.appData ?? APPDATA,
    env: o.env ?? {},
    packaged: o.packaged ?? false,
    host: () => {
      step('host')
      return {
        self: SELF,
        checks: pc.deps,
        readPointer: (appData) => {
          step('readPointer', { path: appData })
          return o.pointer ?? null
        },
        files: {
          exists: (path) => {
            step('exists', { path })
            return (o.taken ?? []).includes(path)
          },
          rename: (from, to) => {
            step('rename', { path: from, to })
            ran.created.push(to)
          },
          removeLink: (path) => step('removeLink', { path })
        },
        now: () => NOW
      }
    },
    ask: async (question) => {
      step('ask')
      ran.questions.push(question)
      return o.answer ?? 'quit'
    },
    restart: () => step('restart'),
    quit: () => step('quit'),
    notice: (level, message) => {
      step('notice')
      ran.notices.push({ level, message })
    },
    attachLog: (file) => {
      step('attachLog', { path: file })
      ran.created.push(win32.dirname(file), file)
    },
    line: (message) => {
      ran.lines.push(message)
      if (o.broken === 'line') throw new Error('line broke')
    }
  })
  return { outcome, ...ran }
}

const stepNames = (ran: Ran): Step[] => ran.steps.map((s) => s.step)

/** What the guard made inside `folder`, each thing taken where its links lead: always nothing at a stop. */
function createdIn(ran: Ran, folder: string): string[] {
  const base = win32.normalize(folder).toLowerCase()
  return ran.created.filter((c) => {
    const q = win32.normalize(ran.pc.whereIs(c)).toLowerCase()
    return q === base || q.startsWith(`${base}\\`)
  })
}

describe('runSyncGuard: the switch', () => {
  it('off, returns at once: nothing on the PC is asked, made or logged, even for a folder it would stop', async () => {
    const root = `${ONEDRIVE}\\Practice`
    const ran = await runGuard({ enabled: false, pointer: root, pc: windowsPc({ files: practice(root, { 'data-lease.json': leaseOf('PC-B') }) }) })
    expect(ran.outcome).toBe('proceed')
    expect(ran.steps).toEqual([])
    expect(ran.lines).toEqual([])
    expect(ran.pc.calls).toEqual([])
  })
})

describe('runSyncGuard: what start-up does with the answer (07 §40.3)', () => {
  it('carries on at a folder no sync program keeps, with one line in the log and nothing made or asked', async () => {
    const ran = await runGuard({ pc: windowsPc({ files: practice(WIN_STANDARD) }) })
    expect(ran.outcome).toBe('proceed')
    expect(ran.steps).toEqual([{ step: 'host' }, { step: 'readPointer', path: APPDATA }])
    expect(ran.lines).toEqual(['sync-folder guard: the data folder is in no folder a sync program keeps'])
    expect(ran.created).toEqual([])
  })

  it('warn: adds a start-up notice and carries on, asking nothing', async () => {
    const ran = await runGuard({ appData: `${ONEDRIVE}\\AppData\\Roaming`, pc: windowsPc({ files: practice(STANDARD_IN_ONEDRIVE) }) })
    expect(ran.outcome).toBe('proceed')
    expect(ran.notices).toEqual([{ level: 'warning', message: 'This PC’s data folder is inside OneDrive. Keep AETERNA CRM to this one PC until it is moved.' }])
    expect(ran.questions).toEqual([])
    expect(ran.created).toEqual([])
    expect(stepNames(ran)).not.toContain('restart')
  })

  for (const holds of [false, true]) {
    const what = holds ? 'that holds a practice' : 'with no database'
    const root = `${ONEDRIVE}\\Practice`
    const pc = (): Fake => windowsPc({ files: holds ? practice(root, { 'data-lease.json': leaseOf('PC-B') }) : {} })
    const says = `The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`

    it(`a pointer to a sync folder ${what}: Use this PC’s own folder sets the pointer aside and asks for a restart`, async () => {
      const ran = await runGuard({ pc: pc(), pointer: root, answer: 'own-folder' })
      expect(ran.outcome).toBe('restart')
      expect(ran.questions).toEqual([
        {
          message: holds ? expect.stringMatching(new RegExp(`^${says.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} It was last used on PC-B at `)) : says,
          detail: `Use this PC’s own folder sets the data folder setting aside and restarts AETERNA CRM with this PC’s own folder, ${WIN_STANDARD}. Nothing in ${root} is changed. ${QUIT_SAYS}`,
          choices: ['own-folder', 'quit']
        }
      ])
      // The log goes to this PC's own folder before the question; the pointer is renamed in one step, then the restart.
      expect(ran.steps).toEqual([
        { step: 'host' },
        { step: 'readPointer', path: APPDATA },
        { step: 'attachLog', path: STANDARD_LOG },
        { step: 'ask' },
        { step: 'exists', path: ASIDE },
        { step: 'rename', path: POINTER, to: ASIDE },
        { step: 'restart' }
      ])
      expect(createdIn(ran, root)).toEqual([])
      expect(ran.lines).toContain(`sync-folder guard: the data folder setting was set aside as ${ASIDE}; restarting with this PC’s own folder`)
      expectOnlyReads(ran.pc)
    })

    it(`a pointer to a sync folder ${what}: Quit changes nothing`, async () => {
      const ran = await runGuard({ pc: pc(), pointer: root, answer: 'quit' })
      expect(ran.outcome).toBe('quit')
      expect(stepNames(ran)).toEqual(['host', 'readPointer', 'attachLog', 'ask', 'quit'])
      expect(ran.created).toEqual([win32.dirname(STANDARD_LOG), STANDARD_LOG])
      expect(createdIn(ran, root)).toEqual([])
      expect(ran.lines).toContain('sync-folder guard: Quit chosen; nothing was changed')
      expectOnlyReads(ran.pc)
    })
  }

  it('sets the pointer aside under the next free name', async () => {
    const ran = await runGuard({ pointer: `${ONEDRIVE}\\Practice`, answer: 'own-folder', taken: [ASIDE, `${ASIDE}-2`] })
    expect(ran.steps.find((s) => s.step === 'rename')).toEqual({ step: 'rename', path: POINTER, to: `${ASIDE}-3` })
  })

  it('the standard folder that is itself a link: Use this PC’s own folder removes the link, never what it points at', async () => {
    const target = `${ONEDRIVE}\\AETERNA CRM`
    const pc = (): Fake => windowsPc({ links: { [WIN_STANDARD]: target }, files: practice(target) })
    const ran = await runGuard({ pc: pc(), answer: 'own-folder' })
    expect(ran.outcome).toBe('restart')
    expect(ran.questions[0]).toEqual({
      message: `AETERNA CRM’s data folder on this PC is a link into OneDrive (${target}). Two PCs using it would damage the practice’s data.`,
      detail: `Use this PC’s own folder removes the link at ${WIN_STANDARD}, never what it points at, and restarts AETERNA CRM with an ordinary folder there. Nothing in ${target} is changed. ${QUIT_SAYS}`,
      choices: ['own-folder', 'quit']
    })
    // The stopped folder is this PC's own and leads into OneDrive, so the log goes to this PC's local folder (P9.10b).
    expect(ran.steps).toEqual([
      { step: 'host' },
      { step: 'readPointer', path: APPDATA },
      { step: 'attachLog', path: LOCAL_LOG },
      { step: 'ask' },
      { step: 'removeLink', path: WIN_STANDARD },
      { step: 'restart' }
    ])
    expect(ran.created).toEqual([win32.dirname(LOCAL_LOG), LOCAL_LOG])
    expect(createdIn(ran, target)).toEqual([])
    expectOnlyReads(ran.pc)

    const quit = await runGuard({ pc: pc(), answer: 'quit' })
    expect(stepNames(quit)).toEqual(['host', 'readPointer', 'attachLog', 'ask', 'quit'])
    expect(createdIn(quit, target)).toEqual([])
  })

  it('a pointer to a folder that is a link: Use this PC’s own folder sets the pointer aside and leaves the link', async () => {
    const root = 'D:\\Data\\AETERNA CRM'
    const ran = await runGuard({ pc: windowsPc({ links: { [root]: `${ONEDRIVE}\\Practice` } }), pointer: root, answer: 'own-folder' })
    expect(ran.outcome).toBe('restart')
    expect(ran.questions[0].choices).toEqual(['own-folder', 'quit'])
    expect(stepNames(ran)).toEqual(['host', 'readPointer', 'attachLog', 'ask', 'exists', 'rename', 'restart'])
    expect(createdIn(ran, root)).toEqual([])
    expect(createdIn(ran, ONEDRIVE)).toEqual([])
  })

  it('a link higher up offers only Quit, naming the link to undo by hand; an answer it did not offer counts as Quit', async () => {
    const pc = windowsPc({ links: { [APPDATA]: `${ONEDRIVE}\\Roaming` }, folders: [`${ONEDRIVE}\\Roaming\\AETERNA CRM`] })
    const ran = await runGuard({ pc, answer: 'own-folder' })
    expect(ran.outcome).toBe('quit')
    expect(ran.questions[0]).toEqual({
      message: `AETERNA CRM’s data folder on this PC is a link into OneDrive (${ONEDRIVE}\\Roaming\\AETERNA CRM). Two PCs using it would damage the practice’s data.`,
      detail:
        `${APPDATA} is a link into OneDrive, made on this PC, and it isn’t AETERNA CRM’s to remove. To use AETERNA CRM here, close it on every PC, ` +
        `put ${APPDATA} back as an ordinary folder on this PC (the administrator’s guide says how), then start it again. ${QUIT_SAYS}`,
      choices: ['quit']
    })
    // Roaming alone is the link: the log goes to this PC's local folder, which the link doesn't reach (P9.10b).
    expect(ran.steps).toEqual([{ step: 'host' }, { step: 'readPointer', path: APPDATA }, { step: 'attachLog', path: LOCAL_LOG }, { step: 'ask' }, { step: 'quit' }])
    expect(ran.created).toEqual([win32.dirname(LOCAL_LOG), LOCAL_LOG])
    expect(createdIn(ran, ONEDRIVE)).toEqual([])
    expectOnlyReads(pc)

    // The whole AppData folder: the highest link is the one named. The local folder is behind it too, so no log is kept anywhere.
    const appData = windowsPc({ links: { 'C:\\Users\\a\\AppData': `${ONEDRIVE}\\AppData` }, folders: [`${ONEDRIVE}\\AppData\\Roaming\\AETERNA CRM`] })
    const whole = await runGuard({ pc: appData })
    expect(whole.questions[0].detail).toMatch(/^C:\\Users\\a\\AppData is a link into OneDrive/)
    expect(stepNames(whole)).toEqual(['host', 'readPointer', 'ask', 'quit'])
    expect(whole.created).toEqual([])

    // A folder the pointer names, below a link: still only Quit, with the log in this PC's own folder.
    const pointed = windowsPc({ links: { 'D:\\Data': `${ONEDRIVE}\\Data` }, folders: [`${ONEDRIVE}\\Data\\AETERNA CRM`] })
    const below = await runGuard({ pc: pointed, pointer: 'D:\\Data\\AETERNA CRM', answer: 'own-folder' })
    expect(below.outcome).toBe('quit')
    expect(below.questions[0]).toMatchObject({ choices: ['quit'], detail: expect.stringMatching(/^D:\\Data is a link into OneDrive/) })
    expect(below.created).toEqual([win32.dirname(STANDARD_LOG), STANDARD_LOG])
  })

  it('a sign of a second PC in this PC’s own folder offers only Quit: there is no other folder of its own to use', async () => {
    const pc = windowsPc({ files: practice(STANDARD_IN_ONEDRIVE, { 'data-lease.json': leaseOf('PC-B') }) })
    const ran = await runGuard({ pc, appData: `${ONEDRIVE}\\AppData\\Roaming`, answer: 'own-folder' })
    expect(ran.outcome).toBe('quit')
    expect(ran.questions[0].choices).toEqual(['quit'])
    expect(ran.questions[0].detail).toBe(
      'That folder is this PC’s own data folder, so AETERNA CRM can’t start here until it is moved out of OneDrive. ' +
        `Close AETERNA CRM on the other PC, move the folder out of OneDrive (the administrator’s guide says how), then start it again. ${QUIT_SAYS}`
    )
    // This PC's own folder is in OneDrive, so the log goes to its local folder (P9.10b).
    expect(ran.steps).toEqual([{ step: 'host' }, { step: 'readPointer', path: `${ONEDRIVE}\\AppData\\Roaming` }, { step: 'attachLog', path: LOCAL_LOG }, { step: 'ask' }, { step: 'quit' }])
    expect(ran.created).toEqual([win32.dirname(LOCAL_LOG), LOCAL_LOG])
    expect(createdIn(ran, ONEDRIVE)).toEqual([])
    expectOnlyReads(pc)
  })

  it('a pointer to a folder that holds this PC’s own folder too offers only Quit, and makes nothing in it', async () => {
    const ran = await runGuard({ appData: `${ONEDRIVE}\\AppData\\Roaming`, pointer: ONEDRIVE, answer: 'own-folder' })
    expect(ran.outcome).toBe('quit')
    expect(ran.questions[0]).toMatchObject({ choices: ['quit'], detail: expect.stringContaining(`This PC’s own data folder, ${STANDARD_IN_ONEDRIVE}, is inside that folder too`) })
    // The log goes to this PC's local folder, outside the stopped folder (P9.10b).
    expect(stepNames(ran)).toEqual(['host', 'readPointer', 'attachLog', 'ask', 'quit'])
    expect(ran.created).toEqual([win32.dirname(LOCAL_LOG), LOCAL_LOG])
    expect(createdIn(ran, ONEDRIVE)).toEqual([])
  })

  it('AETERNA_DATA_DIR naming a sync folder offers only Quit and reads no pointer; an installed copy ignores it', async () => {
    const env = { AETERNA_DATA_DIR: ` ${ONEDRIVE}\\Practice ` }
    const ran = await runGuard({ env, pointer: 'D:\\Data\\AETERNA CRM', answer: 'own-folder' })
    expect(ran.outcome).toBe('quit')
    expect(ran.questions[0]).toEqual({
      message: `The data folder is set to ${ONEDRIVE}\\Practice, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`,
      detail: `AETERNA_DATA_DIR names that folder. Clear it to use this PC’s own folder. ${QUIT_SAYS}`,
      choices: ['quit']
    })
    expect(stepNames(ran)).toEqual(['host', 'attachLog', 'ask', 'quit'])
    expect(createdIn(ran, `${ONEDRIVE}\\Practice`)).toEqual([])

    const installed = await runGuard({ env, packaged: true, pointer: 'D:\\Data\\AETERNA CRM' })
    expect(installed.outcome).toBe('proceed')
    expect(stepNames(installed)).toEqual(['host', 'readPointer'])
  })

  it('AETERNA_SYNC_ROOTS names extra sync roots in a copy run from source; an installed copy ignores it and says so', async () => {
    const root = 'D:\\Synced\\AETERNA CRM'
    const pc = (): Fake => windowsPc({ folders: ['D:\\Synced'] })
    expect((await runGuard({ pc: pc(), pointer: root })).outcome).toBe('proceed')

    const env = { AETERNA_SYNC_ROOTS: ' E:\\Elsewhere ; ; relative;D:\\Synced ' }
    const ran = await runGuard({ pc: pc(), env, pointer: root })
    expect(ran.outcome).toBe('quit')
    expect(ran.questions[0]).toMatchObject({
      message: `The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`,
      choices: ['own-folder', 'quit']
    })

    const installed = await runGuard({ pc: pc(), env, packaged: true, pointer: root })
    expect(installed.outcome).toBe('proceed')
    expect(installed.lines).toContain(SYNC_ROOTS_IGNORED_WARNING)

    // Split as PATH is: by ':' on a Mac or Linux.
    const linux = fakePc({ platform: 'linux', folders: ['/srv/synced'] })
    const onLinux = await runGuard({ pc: linux, appData: '/home/a/.config', env: { AETERNA_SYNC_ROOTS: '/tmp/x:/srv/synced' }, pointer: '/srv/synced/AETERNA CRM' })
    expect(onLinux.outcome).toBe('quit')
    expect(onLinux.steps).toContainEqual({ step: 'attachLog', path: '/home/a/.config/AETERNA CRM/logs/startup.log' })

    // The decision itself: a link into one, and a folder outside them all.
    const linked = windowsPc({ links: { [WIN_STANDARD]: 'D:\\Synced\\Practice' }, folders: ['D:\\Synced\\Practice'] })
    expect(guardDataRoot(input(WIN_STANDARD), { ...linked.deps, extraRoots: ['D:\\Synced'] })).toMatchObject({ action: 'stop', reason: 'link', facts: { program: 'OneDrive', syncRoot: 'D:\\Synced', link: 'data-folder' } })
    expect(stopped(guardDataRoot(input('D:\\Data\\AETERNA CRM'), { ...pc().deps, extraRoots: ['D:\\Synced'] }))).toBe('proceed/not-synced')
  })
})

describe('runSyncGuard: a throw anywhere inside gives proceed and a line in the log', () => {
  const pointer = `${ONEDRIVE}\\Practice`
  const cases: { broken: Step; options: RunOptions; says: string }[] = [
    { broken: 'host', options: { pointer }, says: 'host broke' },
    { broken: 'readPointer', options: { pointer }, says: 'readPointer broke' },
    { broken: 'attachLog', options: { pointer }, says: 'attachLog broke' },
    { broken: 'ask', options: { pointer }, says: 'ask broke' },
    { broken: 'exists', options: { pointer, answer: 'own-folder' }, says: 'exists broke' },
    { broken: 'rename', options: { pointer, answer: 'own-folder' }, says: 'rename broke' },
    { broken: 'restart', options: { pointer, answer: 'own-folder' }, says: 'restart broke' },
    { broken: 'quit', options: { pointer, answer: 'quit' }, says: 'quit broke' },
    { broken: 'removeLink', options: { pc: windowsPc({ links: { [WIN_STANDARD]: `${ONEDRIVE}\\AETERNA CRM` }, folders: [`${ONEDRIVE}\\AETERNA CRM`] }), answer: 'own-folder' }, says: 'removeLink broke' },
    { broken: 'notice', options: { appData: `${ONEDRIVE}\\AppData\\Roaming` }, says: 'notice broke' },
    { broken: 'line', options: {}, says: 'line broke' }
  ]
  for (const c of cases) {
    it(`with ${c.broken} made to throw`, async () => {
      const ran = await runGuard({ ...c.options, broken: c.broken })
      expect(ran.outcome).toBe('proceed')
      expect(ran.lines).toContain(`sync-folder guard: ${c.says}; start-up carries on`)
      if (c.broken !== 'restart') expect(stepNames(ran)).not.toContain('restart')
    })
  }

  it('with a read of the decision made to throw', async () => {
    const ran = await runGuard({ pc: windowsPc({ broken: 'realPath' }), pointer })
    expect(ran.outcome).toBe('proceed')
    expect(ran.lines).toEqual(['sync-folder guard couldn’t finish its check, so start-up carries on: realPath broke'])
    expect(ran.questions).toEqual([])
  })
})

describe('runSyncGuard: where a stop is logged (P9.10b)', () => {
  const target = `${ONEDRIVE}\\AETERNA Linked`
  const linkedPc = (): Fake => windowsPc({ links: { [WIN_STANDARD]: target }, files: practice(target) })
  const stopLine = `sync-folder guard stopped start-up (link, the folder is a link): ${WIN_STANDARD} is kept by OneDrive (${ONEDRIVE})`

  it('the data folder is a link: the stop, the choice and what came of it go to this PC’s local folder, and nothing is made where the link leads', async () => {
    // The standard folder's own logs folder is behind the link, in OneDrive: a log attached there would be made in the cloud folder.
    expect(linkedPc().whereIs(STANDARD_LOG)).toBe(`${target}\\logs\\startup.log`)

    const quit = await runGuard({ pc: linkedPc(), answer: 'quit' })
    expect(quit.outcome).toBe('quit')
    expect(quit.steps.filter((s) => s.step === 'attachLog')).toEqual([{ step: 'attachLog', path: LOCAL_LOG }])
    // The log is attached before the stop is written, so every line reaches it.
    expect(stepNames(quit).indexOf('attachLog')).toBeLessThan(stepNames(quit).indexOf('ask'))
    expect(quit.lines).toEqual([stopLine, 'sync-folder guard: Quit chosen; nothing was changed'])
    expect(quit.created).toEqual([win32.dirname(LOCAL_LOG), LOCAL_LOG])
    expect(createdIn(quit, target)).toEqual([])
    expect(createdIn(quit, ONEDRIVE)).toEqual([])
    expectOnlyReads(quit.pc)

    const own = await runGuard({ pc: linkedPc(), answer: 'own-folder' })
    expect(own.outcome).toBe('restart')
    expect(own.lines).toEqual([
      stopLine,
      'sync-folder guard: Use this PC’s own folder chosen',
      `sync-folder guard: the link at ${WIN_STANDARD} was removed; restarting with this PC’s own folder`
    ])
    expect(createdIn(own, target)).toEqual([])
  })

  it('a link higher up: the log goes to the local folder when the link doesn’t reach it, and nowhere when it does', async () => {
    const roaming = windowsPc({ links: { [APPDATA]: `${ONEDRIVE}\\Roaming` }, folders: ['C:\\Users\\a\\AppData\\Local', `${ONEDRIVE}\\Roaming\\AETERNA CRM`] })
    const ran = await runGuard({ pc: roaming })
    expect(ran.outcome).toBe('quit')
    expect(ran.steps).toContainEqual({ step: 'attachLog', path: LOCAL_LOG })
    expect(ran.lines).toEqual([
      `sync-folder guard stopped start-up (link, a folder above it is a link): ${WIN_STANDARD} is kept by OneDrive (${ONEDRIVE})`,
      'sync-folder guard: Quit chosen; nothing was changed'
    ])
    expect(createdIn(ran, `${ONEDRIVE}\\Roaming`)).toEqual([])
    expect(createdIn(ran, ONEDRIVE)).toEqual([])

    // The whole profile is a link into a OneDrive on another drive: AppData\Local is behind it as well, so nothing is written at all.
    const profile = fakePc({
      env: { OneDrive: 'D:\\OneDrive', LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' },
      links: { 'C:\\Users\\a': 'D:\\OneDrive\\Profile' },
      folders: ['D:\\OneDrive\\Profile\\AppData\\Roaming\\AETERNA CRM', 'D:\\OneDrive\\Profile\\AppData\\Local']
    })
    const behind = await runGuard({ pc: profile })
    expect(behind.outcome).toBe('quit')
    expect(behind.questions).toHaveLength(1)
    expect(stepNames(behind)).not.toContain('attachLog')
    expect(behind.created).toEqual([])
  })

  it('a pointer: the standard folder keeps the log as before, unless it is a link, is in the sync folder or is inside the stopped folder', async () => {
    const root = `${ONEDRIVE}\\Practice`
    // The standard folder is an ordinary one outside the stop: today's log.
    const plain = await runGuard({ pointer: root })
    expect(plain.steps).toContainEqual({ step: 'attachLog', path: STANDARD_LOG })
    expect(plain.created).toEqual([win32.dirname(STANDARD_LOG), STANDARD_LOG])
    expect(createdIn(plain, ONEDRIVE)).toEqual([])

    // The standard folder, where the pointer was read, is itself a link into OneDrive.
    const linked = await runGuard({ pc: linkedPc(), pointer: root })
    expect(linked.questions[0].message).toBe(`The data folder is set to ${root}, which OneDrive keeps. AETERNA CRM does not keep its working data in a synced folder.`)
    expect(linked.steps.filter((s) => s.step === 'attachLog')).toEqual([{ step: 'attachLog', path: LOCAL_LOG }])
    expect(createdIn(linked, target)).toEqual([])
    expect(createdIn(linked, ONEDRIVE)).toEqual([])

    // The standard folder is in the same OneDrive, beside the stopped folder.
    const beside = await runGuard({ appData: `${ONEDRIVE}\\AppData\\Roaming`, pointer: root })
    expect(beside.questions[0].choices).toEqual(['own-folder', 'quit'])
    expect(beside.steps.filter((s) => s.step === 'attachLog')).toEqual([{ step: 'attachLog', path: LOCAL_LOG }])
    expect(createdIn(beside, ONEDRIVE)).toEqual([])

    // The pointer names a folder that holds the standard folder.
    const holds = await runGuard({ appData: `${ONEDRIVE}\\AppData\\Roaming`, pointer: ONEDRIVE })
    expect(holds.steps.filter((s) => s.step === 'attachLog')).toEqual([{ step: 'attachLog', path: LOCAL_LOG }])
    expect(createdIn(holds, ONEDRIVE)).toEqual([])

    // AETERNA_SYNC_ROOTS names the local folder too (a copy run from source): no folder will do, so nothing is written.
    const none = await runGuard({ pc: linkedPc(), env: { AETERNA_SYNC_ROOTS: 'C:\\Users\\a\\AppData\\Local' } })
    expect(none.outcome).toBe('quit')
    expect(none.created).toEqual([])
  })

  it('names this PC’s local folder on each system', async () => {
    // Windows without LOCALAPPDATA: AppData\Local under the home folder.
    const bare = fakePc({ env: { OneDrive: ONEDRIVE }, links: { [WIN_STANDARD]: target }, folders: [target] })
    expect((await runGuard({ pc: bare })).steps).toContainEqual({ step: 'attachLog', path: LOCAL_LOG })

    const icloud = '/Users/a/Library/Mobile Documents/com~apple~CloudDocs/AETERNA CRM'
    const mac = fakePc({ platform: 'darwin', links: { [MAC_STANDARD]: icloud }, folders: [icloud] })
    const onMac = await runGuard({ pc: mac, appData: '/Users/a/Library/Application Support' })
    expect(onMac.outcome).toBe('quit')
    expect(onMac.steps).toContainEqual({ step: 'attachLog', path: '/Users/a/Library/Logs/AETERNA CRM/logs/startup.log' })

    const linux = (env: Record<string, string>): Fake =>
      fakePc({ platform: 'linux', env, links: { '/home/a/.config/AETERNA CRM': '/home/a/Dropbox/AETERNA CRM' }, folders: ['/home/a/Dropbox/AETERNA CRM'] })
    expect((await runGuard({ pc: linux({}), appData: '/home/a/.config' })).steps).toContainEqual({ step: 'attachLog', path: '/home/a/.local/state/AETERNA CRM/logs/startup.log' })
    expect((await runGuard({ pc: linux({ XDG_STATE_HOME: '/var/state/a' }), appData: '/home/a/.config' })).steps).toContainEqual({
      step: 'attachLog',
      path: '/var/state/a/AETERNA CRM/logs/startup.log'
    })
  })

  it('a log that can’t be kept there never turns the stop into a start', async () => {
    // The local folder can't be written to.
    const unwritable = await runGuard({ pc: linkedPc(), broken: 'attachLog', answer: 'own-folder' })
    expect(unwritable.outcome).toBe('restart')
    expect(unwritable.lines).toContain(`sync-folder guard: no log could be kept at ${LOCAL_LOG}: attachLog broke`)
    expect(unwritable.lines).toContain(stopLine)
    expect(unwritable.created).toEqual([])

    // The local folder can't be looked at: it is passed over, and the stop stands.
    const pc = linkedPc()
    const realPath = pc.deps.probe.realPath
    pc.deps.probe.realPath = (q) => {
      if (q.toLowerCase().startsWith(LOCAL.toLowerCase())) throw new Error('the disk broke')
      return realPath(q)
    }
    const unseen = await runGuard({ pc, answer: 'quit' })
    expect(unseen.outcome).toBe('quit')
    expect(stepNames(unseen)).toEqual(['host', 'readPointer', 'ask', 'quit'])
    expect(unseen.created).toEqual([])
  })
})

describe('messageBoxQuestion', () => {
  it('asks in a plain message box, Quit last and the default, and takes any other answer as Quit', async () => {
    const boxes: GuardMessageBox[] = []
    let response = 0
    const ask = messageBoxQuestion(async (box) => {
      boxes.push(box)
      return { response }
    })
    const both: GuardQuestion = { message: 'The data folder is set to …', detail: 'Use this PC’s own folder …', choices: ['own-folder', 'quit'] }
    expect(await ask(both)).toBe('own-folder')
    expect(boxes[0]).toEqual({
      type: 'warning',
      title: 'AETERNA CRM',
      message: 'The data folder is set to …',
      detail: 'Use this PC’s own folder …',
      buttons: ['Use this PC’s own folder', 'Quit'],
      defaultId: 1,
      cancelId: 1,
      noLink: true
    })
    for (const r of [1, 2, -1]) {
      response = r
      expect(await ask(both), String(r)).toBe('quit')
    }
    response = 0
    expect(await ask({ ...both, choices: ['quit'] })).toBe('quit')
    expect(boxes.at(-1)).toMatchObject({ buttons: ['Quit'], defaultId: 0, cancelId: 0 })
  })
})

describe('the guard’s changes on a real disk', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
  })

  it('removes a link to a folder that holds files, leaving the folder and its files, and refuses a folder', () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-link-')))
    dirs.push(dir)
    const target = join(dir, 'OneDrive', 'AETERNA CRM')
    mkdirSync(join(target, 'documents'), { recursive: true })
    writeFileSync(join(target, 'aeterna.db'), 'SQLite format 3')
    const link = join(dir, 'AETERNA CRM')
    symlinkSync(target, link, 'junction')

    hostGuardFiles.removeLink(link)
    expect(existsSync(link)).toBe(false)
    expect(readdirSync(target).sort()).toEqual(['aeterna.db', 'documents'])
    expect(readFileSync(join(target, 'aeterna.db'), 'utf8')).toBe('SQLite format 3')

    // A folder, holding files or not, is never removed.
    expect(() => hostGuardFiles.removeLink(target)).toThrow('is a folder, not a link')
    expect(readdirSync(target).sort()).toEqual(['aeterna.db', 'documents'])
    const empty = join(dir, 'empty')
    mkdirSync(empty)
    expect(() => hostGuardFiles.removeLink(empty)).toThrow()
    expect(existsSync(empty)).toBe(true)
  })

  it('logs a stop at a data folder that is a link in this PC’s local folder, and makes nothing where the link leads (P9.10b)', async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'aeterna-stop-log-')))
    dirs.push(home)
    const appData = join(home, 'Roaming')
    const target = join(home, 'Dropbox', 'AETERNA Linked')
    mkdirSync(appData)
    mkdirSync(join(target, 'documents'), { recursive: true })
    writeFileSync(join(target, 'aeterna.db'), 'SQLite format 3')
    const link = join(appData, 'AETERNA CRM')
    symlinkSync(target, link, 'junction')
    const under = (dir: string): string[] => (readdirSync(dir, { recursive: true }) as string[]).sort()
    const before = under(target)

    // This PC's local folder, as each system names it, inside the temporary home: nothing is written outside it.
    const local = process.platform === 'darwin' ? join(home, 'Library', 'Logs') : join(home, 'Local')
    const probe = { ...hostSyncProbe(), home, env: { LOCALAPPDATA: local, XDG_STATE_HOME: local }, registryRoots: () => [] }
    const log = join(local, 'AETERNA CRM', 'logs', 'startup.log')
    /** Start-up's own runner writes the log, as in the app. */
    const run = async (answer: GuardChoice): Promise<{ outcome: SyncGuardOutcome; runner: StartupRunner }> => {
      const runner = new StartupRunner(9, () => {})
      const outcome = await runSyncGuard({
        enabled: true,
        appData,
        env: {},
        packaged: true,
        host: () => ({ ...hostGuardHost(null), checks: { ...hostSyncGuardDeps(null), probe } }),
        ask: async () => answer,
        restart: () => {},
        quit: () => {},
        notice: () => {},
        attachLog: (file) => runner.attachLog(file),
        line: (message) => runner.line(message)
      })
      return { outcome, runner }
    }

    const quit = await run('quit')
    expect(quit.outcome).toBe('quit')
    expect(quit.runner.logFile).toBe(log)
    const afterQuit = readFileSync(log, 'utf8')
    expect(afterQuit).toContain(`sync-folder guard stopped start-up (link, the folder is a link): ${link} is kept by Dropbox (${join(home, 'Dropbox')})`)
    expect(afterQuit).toContain('sync-folder guard: Quit chosen; nothing was changed')
    // Nothing was made where the link leads, and the link is as it was.
    expect(under(target)).toEqual(before)
    expect(existsSync(join(link, 'logs'))).toBe(false)
    expect(existsSync(join(link, 'aeterna.db'))).toBe(true)

    const own = await run('own-folder')
    expect(own.outcome).toBe('restart')
    const afterOwn = readFileSync(log, 'utf8')
    expect(afterOwn).toContain('sync-folder guard: Use this PC’s own folder chosen')
    expect(afterOwn).toContain(`sync-folder guard: the link at ${link} was removed; restarting with this PC’s own folder`)
    expect(existsSync(link)).toBe(false)
    expect(under(target)).toEqual(before)
    expect(readFileSync(join(target, 'aeterna.db'), 'utf8')).toBe('SQLite format 3')
  })
})

describe('start-up step 2', () => {
  /** The body of `runner.run(2, 'Data folder', …)` in the main process's start-up. */
  function dataFolderStep(): ts.Block {
    const file = resolve('src/main/index.ts')
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let body: ts.Block | undefined
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'run' && node.arguments.length >= 3) {
        const [n, , step] = node.arguments
        if (ts.isNumericLiteral(n) && n.text === '2' && (ts.isArrowFunction(step) || ts.isFunctionExpression(step)) && ts.isBlock(step.body)) body = step.body
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
    if (!body) throw new Error('Start-up step 2 was not found in src/main/index.ts.')
    return body
  }

  /** The functions the step calls by name, in the order their calls start. */
  function callsIn(body: ts.Block): string[] {
    const names: string[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node)) {
        const callee = node.expression
        if (ts.isIdentifier(callee)) names.push(callee.text)
        else if (ts.isPropertyAccessExpression(callee)) names.push(`${callee.expression.getText()}.${callee.name.text}`)
      }
      ts.forEachChild(node, visit)
    }
    visit(body)
    return names
  }

  it('calls the guard first, with the switch, before the folder is resolved, made or logged to', () => {
    const body = dataFolderStep()
    const calls = callsIn(body)
    // Only the appData path is read before it.
    expect(calls.slice(0, 2)).toEqual(['app.getPath', 'runSyncGuard'])
    const guard = calls.indexOf('runSyncGuard')
    for (const later of ['resolveDataRoot', 'dataPathsFor', 'ensureDataFolders', 'setDataPaths', 'runner.attachLog', 'holdLease', 'startCrashReports']) {
      expect(calls.indexOf(later), later).toBeGreaterThan(guard)
    }
    const text = body.getText()
    expect(text).toContain('enabled: SEVERAL_PCS.syncFolderGuard')
    expect(text).toContain("if (guarded !== 'proceed') return null")
  })
})
