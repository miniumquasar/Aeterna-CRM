/**
 * Start-up step 2's lease, as start-up's choices make it (P9.49; 07 §57.3,
 * §58.2; OD-106).
 *
 * The step is driven with fakes for everything it calls, and the calls are
 * compared: with the networkFolders switch off, or on with a local root, it
 * makes today's calls in today's order and reads the way only with the
 * switch on; with it on and a network root it loads this PC's identity and
 * takes the strict lease as `{ pcId, pc, user }`. A stop, or no identity,
 * ends start-up before any lease is taken, with the reason as the message
 * and data-mode.json left as it was (read from a scratch folder by the real
 * readDataMode). The last block pins that src/main/index.ts makes the one
 * call after the sync guard and dataPathsFor, with no branching of its own.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { afterEach, describe, expect, it } from 'vitest'
import { DATA_MODE_FILE, NEWER_VERSION_STOP, readDataMode, type DataModeReading } from '@main/app/data-mode'
import type { DataLease, HeldLease, HeldStrictLease, HoldStrictLeaseOptions, LeaseHolder, LeaseReading, LeaseWatch, WatchLeaseOptions } from '@main/app/lease'
import { createMemoryLogger } from '@main/app/logger'
import type { DataRootKind } from '@main/app/paths'
import { PC_DIR_IGNORED_WARNING, type PcFolder } from '@main/app/pc-folder'
import type { PcIdentity, PcIdentityResult } from '@main/app/pc-identity'
import { isPlainError } from '@main/app/plain-error'
import {
  dataRootSource,
  readModeFileAppVersion,
  takeStartupLease,
  type DataFolderDeps,
  type StartupLeaseHeld,
  type StartupLeaseOptions
} from '@main/startup/data-folder'
import type { InUseWindowFiles, TakeLeaseOptions, TakeNetworkLeaseOptions } from '@main/startup/in-use-window'
import { startupChoices, type StartupFacts } from '@main/startup/mode'
import { DATA_FOLDER_NAME } from '@shared/product'
import { SEVERAL_PCS, type SeveralPcsSwitches } from '@shared/several-pcs'

const ROOT = resolve(__dirname, '../..')

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function scratch(): string {
  const d = mkdtempSync(join(tmpdir(), 'aeterna-data-folder-'))
  dirs.push(d)
  return d
}

const OFF: SeveralPcsSwitches = { ...SEVERAL_PCS, networkFolders: false }
const ON: SeveralPcsSwitches = { ...SEVERAL_PCS, networkFolders: true }

const APP_DATA = '/home/anna/.config'
const ROOTS: Readonly<Record<DataRootKind, string>> = { local: '/srv/practice', network: '/mnt/nas/Practice/AETERNA CRM' }
const PC_FOLDER: PcFolder = { folder: '/home/anna/.config/AETERNA CRM', warnings: [] }
const FILES: InUseWindowFiles = { preloadPath: 'preload.js', rendererFile: 'index.html', devServerUrl: null }
const HERE: LeaseHolder = { pc: 'OFFICE-1', user: 'anna' }
const PC_ID = '0A0A0A0A0A0A0A0A0A0A0A0A0A'
const T0 = new Date('2026-11-24T09:12:00.000Z')

const IDENTITY: PcIdentity = {
  id: PC_ID,
  publicKey: 'public',
  createdAt: T0.toISOString(),
  file: `${PC_FOLDER.folder}/pc-identity.json`,
  sign: () => new Uint8Array(64),
  verify: () => false
}

/** A ready reading, as readDataMode gives it with no file. */
function derived(kind: DataRootKind): DataModeReading {
  return kind === 'network'
    ? { state: 'ready', way: 2, mode: 'network-folder', source: 'derived', file: `${PC_FOLDER.folder}/${DATA_MODE_FILE}`, warnings: [] }
    : { state: 'ready', way: 1, mode: 'this-pc', source: 'derived', file: `${PC_FOLDER.folder}/${DATA_MODE_FILE}`, warnings: [] }
}

interface Harness {
  options: StartupLeaseOptions
  deps: DataFolderDeps
  /** The functions called, by name, in order. */
  calls: string[]
  facts: StartupFacts[]
  lines: string[]
  log: ReturnType<typeof createMemoryLogger>
  todayHeld: HeldLease
  strictHeld: HeldStrictLease
  takeToday: TakeLeaseOptions[]
  takeNetwork: TakeNetworkLeaseOptions[]
  strictHolds: Array<{ root: string; o: HoldStrictLeaseOptions }>
  watches: Array<{ root: string; o: WatchLeaseOptions }>
  identityAsked: Array<{ folder: string; now: Date }>
  modeReads: Array<{ folder: string; kind: DataRootKind; packaged: boolean }>
}

interface HarnessSetup {
  kind?: DataRootKind
  switches?: SeveralPcsSwitches
  reading?: DataModeReading
  identity?: PcIdentityResult
  /** What the in-use windows end with: the lease, or null for Quit. */
  quit?: boolean
  options?: Partial<StartupLeaseOptions>
  deps?: Partial<DataFolderDeps>
}

function harness(setup: HarnessSetup = {}): Harness {
  const kind = setup.kind ?? 'local'
  const calls: string[] = []
  const facts: StartupFacts[] = []
  const lines: string[] = []
  const log = createMemoryLogger()
  const todayLease: DataLease = { version: 1, pc: HERE.pc, user: HERE.user, since: T0.toISOString(), heartbeat: T0.toISOString() }
  const todayHeld: HeldLease = { lease: todayLease, release: () => calls.push('release') }
  const strictHeld: HeldStrictLease = {
    lock: { version: 1, pcId: PC_ID, pc: HERE.pc, user: HERE.user, since: T0.toISOString(), counter: 0 },
    lease: todayLease,
    check: () => 'held',
    release: () => calls.push('release')
  }
  const watch: LeaseWatch = { read: () => ({ state: 'none', lock: null }), current: () => ({ state: 'none', lock: null }), stop: () => undefined }
  const h: Harness = {
    options: {
      paths: { root: ROOTS[kind], kind },
      appData: APP_DATA,
      env: {},
      packaged: false,
      pcFolder: PC_FOLDER,
      switches: setup.switches ?? OFF,
      keepOpen: false,
      self: HERE,
      now: () => T0,
      today: {
        read: (): LeaseReading => {
          calls.push('readLease')
          return { state: 'none', lease: null }
        },
        hold: async () => {
          calls.push('holdLease')
          return todayHeld
        }
      },
      window: FILES,
      log,
      line: (message) => lines.push(message),
      ...setup.options
    },
    deps: {
      readDataMode: (folder, rootKind, _env, packaged) => {
        calls.push('readDataMode')
        h.modeReads.push({ folder, kind: rootKind, packaged })
        return setup.reading ?? derived(rootKind)
      },
      modeFileAppVersion: () => {
        calls.push('modeFileAppVersion')
        return undefined
      },
      startupChoices: (f) => {
        calls.push('startupChoices')
        facts.push(f)
        return startupChoices(f)
      },
      loadPcIdentity: (folder, now) => {
        calls.push('loadPcIdentity')
        h.identityAsked.push({ folder, now })
        return setup.identity ?? { state: 'ready', identity: IDENTITY, created: false }
      },
      takeDataFolderLease: async (o) => {
        calls.push('takeDataFolderLease')
        h.takeToday.push(o)
        const held = await o.hold(() => false)
        return setup.quit ? null : held
      },
      takeNetworkFolderLease: async (o) => {
        calls.push('takeNetworkFolderLease')
        h.takeNetwork.push(o)
        o.watch(() => undefined)
        const held = await o.hold(null, () => false)
        return setup.quit ? null : held
      },
      holdStrictLease: async (root, o) => {
        calls.push('holdStrictLease')
        h.strictHolds.push({ root, o })
        return strictHeld
      },
      watchLease: (root, o) => {
        calls.push('watchLease')
        h.watches.push({ root, o })
        return watch
      },
      ...setup.deps
    },
    calls,
    facts,
    lines,
    log,
    todayHeld,
    strictHeld,
    takeToday: [],
    takeNetwork: [],
    strictHolds: [],
    watches: [],
    identityAsked: [],
    modeReads: []
  }
  return h
}

async function run(h: Harness): Promise<StartupLeaseHeld | null> {
  return takeStartupLease(h.options, h.deps)
}

/** The stop start-up shows through the error window: a PlainError and its words. */
async function stopOf(h: Harness): Promise<string> {
  const err: unknown = await run(h).then(
    () => null,
    (e: unknown) => e
  )
  if (!isPlainError(err)) throw new Error(`expected a stop, got ${String(err)}`)
  return err.message
}

const LEASE_CALLS = ['takeDataFolderLease', 'takeNetworkFolderLease', 'holdLease', 'readLease', 'holdStrictLease', 'watchLease']
const leaseCalls = (calls: string[]): string[] => calls.filter((c) => LEASE_CALLS.includes(c))

// ── Today's lease ────────────────────────────────────────────────────────────

describe('with networkFolders off', () => {
  it.each(['local', 'network'] as const)('makes today’s calls in today’s order on a %s root, and never reads the way', async (kind) => {
    const h = harness({ kind, switches: OFF })
    const taken = await run(h)
    expect(h.calls).toEqual(['startupChoices', 'takeDataFolderLease', 'holdLease'])
    expect(taken).toEqual({ kind: 'today', lease: h.todayHeld, choices: expect.objectContaining({ dataFolder: expect.objectContaining({ lease: 'today' }) }) })
    // Step 2's own readLease and holdLease, the window files, the lease's log and the start-up log's line.
    const [o] = h.takeToday
    expect(o.read).toBe(h.options.today.read)
    expect(o.hold).toBe(h.options.today.hold)
    expect(o.now).toBe(h.options.now)
    expect(o.window).toBe(FILES)
    expect(o.line).toBe(h.options.line)
    o.log.info('a line of the lease')
    expect(h.log.lines.at(-1)).toContain('[lease]')
    expect(h.lines).toEqual([])
  })

  it('asks startupChoices once, with no reading, even when the way would stop', async () => {
    const reading: DataModeReading = { state: 'stop', reason: 'newer-version', message: 'would stop', file: '/x/data-mode.json', warnings: [] }
    const h = harness({ kind: 'network', switches: OFF, reading, options: { pcFolder: { folder: PC_FOLDER.folder, warnings: [PC_DIR_IGNORED_WARNING] } } })
    await expect(run(h)).resolves.toMatchObject({ kind: 'today' })
    expect(h.calls.filter((c) => c === 'startupChoices')).toHaveLength(1)
    expect(h.calls).not.toContain('readDataMode')
    expect(h.facts[0].dataMode).toBeNull()
    // The PC folder isn't used with the switch off, so its warning isn't logged.
    expect(h.lines).toEqual([])
  })

  it('resolves null when Quit is chosen in the in-use window', async () => {
    const h = harness({ switches: OFF, quit: true })
    await expect(run(h)).resolves.toBeNull()
  })
})

describe('with networkFolders on and a local root', () => {
  it('reads the way first, then takes today’s lease exactly as with the switch off', async () => {
    const off = harness({ kind: 'local', switches: OFF })
    await run(off)
    const on = harness({ kind: 'local', switches: ON })
    const taken = await run(on)
    expect(on.calls).toEqual(['readDataMode', 'startupChoices', 'takeDataFolderLease', 'holdLease'])
    expect(leaseCalls(on.calls)).toEqual(leaseCalls(off.calls))
    expect(on.modeReads).toEqual([{ folder: PC_FOLDER.folder, kind: 'local', packaged: false }])
    expect(on.calls).not.toContain('loadPcIdentity')
    expect(taken?.kind).toBe('today')
    expect(on.takeToday[0].read).toBe(on.options.today.read)
    expect(on.takeToday[0].hold).toBe(on.options.today.hold)
  })
})

// ── Way 2: the strict lease ──────────────────────────────────────────────────

describe('with networkFolders on and a network root', () => {
  it('loads this PC’s identity from its folder, then takes the strict lease as { pcId, pc, user }', async () => {
    const h = harness({ kind: 'network', switches: ON })
    const taken = await run(h)
    expect(h.calls).toEqual(['readDataMode', 'startupChoices', 'loadPcIdentity', 'takeNetworkFolderLease', 'watchLease', 'holdStrictLease'])
    expect(h.identityAsked).toEqual([{ folder: PC_FOLDER.folder, now: T0 }])
    expect(h.strictHolds).toHaveLength(1)
    const { root, o } = h.strictHolds[0]
    expect(root).toBe(ROOTS.network)
    expect(o.self).toEqual({ pcId: PC_ID, pc: 'OFFICE-1', user: 'anna' })
    expect(o.stale).toBeNull()
    expect(o.now).toBe(h.options.now)
    expect(h.watches).toEqual([{ root: ROOTS.network, o: expect.objectContaining({ self: { pcId: PC_ID, pc: 'OFFICE-1', user: 'anna' } }) }])
    expect(h.calls).not.toContain('takeDataFolderLease')
    expect(taken).toEqual({ kind: 'strict', lease: h.strictHeld, identity: IDENTITY, choices: expect.objectContaining({ dataFolder: expect.objectContaining({ lease: 'strict' }) }) })
    // The in-use window gets the step's window files, the lease's log and the start-up log's line.
    const [w] = h.takeNetwork
    expect(w.window).toBe(FILES)
    expect(w.line).toBe(h.options.line)
    expect(h.lines).toContain(`this PC’s identity: ${PC_ID}`)
  })

  it('passes the stale lock and the confirmation the in-use window gives through to the strict lease', async () => {
    const lock = { version: 1 as const, pcId: '0B0B0B0B0B0B0B0B0B0B0B0B0B', pc: 'OFFICE-2', user: 'ben', since: T0.toISOString(), counter: 7 }
    const confirm = (): boolean => true
    const h = harness({
      kind: 'network',
      switches: ON,
      deps: {
        takeNetworkFolderLease: async (o) => {
          h.calls.push('takeNetworkFolderLease')
          return o.hold(lock, confirm)
        }
      }
    })
    await run(h)
    expect(h.strictHolds[0].o.stale).toBe(lock)
    expect(h.strictHolds[0].o.confirmTakeOver).toBe(confirm)
  })

  it('logs the PC folder’s warning and the reading’s', async () => {
    const reading: DataModeReading = { ...derived('network'), warnings: ['AETERNA_DATA_MODE is set but ignored.'] }
    const h = harness({ kind: 'network', switches: ON, reading, options: { pcFolder: { folder: PC_FOLDER.folder, warnings: [PC_DIR_IGNORED_WARNING] } } })
    await run(h)
    expect(h.lines.slice(0, 2)).toEqual([PC_DIR_IGNORED_WARNING, 'AETERNA_DATA_MODE is set but ignored.'])
    expect(h.log.lines.join('\n')).toContain(PC_DIR_IGNORED_WARNING)
  })

  it('logs a new identity, and one made again after the earlier file was set aside', async () => {
    const made = harness({ kind: 'network', switches: ON, identity: { state: 'ready', identity: IDENTITY, created: true } })
    await run(made)
    expect(made.lines).toContain('this PC’s identity was made')
    const again = harness({
      kind: 'network',
      switches: ON,
      identity: { state: 'ready', identity: IDENTITY, created: true, replaced: 'unsealable', setAsideAs: 'pc-identity.json.set-aside-20261124T091200Z' }
    })
    await run(again)
    expect(again.lines).toContain('this PC’s identity was made again (unsealable); the earlier file was set aside as pc-identity.json.set-aside-20261124T091200Z')
  })

  it('logs the strict lease’s loss and its heartbeat’s problems (P9.50 acts on the loss)', async () => {
    const h = harness({ kind: 'network', switches: ON })
    await run(h)
    const { o } = h.strictHolds[0]
    o.onLost?.({ version: 1, pc: 'OFFICE-2', user: 'ben', since: T0.toISOString(), heartbeat: T0.toISOString() })
    o.onLost?.(null)
    o.onProblem?.('The lock couldn’t be read just now.')
    const logged = h.log.lines.join('\n')
    expect(logged).toMatch(/\[lease\].*This PC no longer holds the network folder’s lease: OFFICE-2 \(ben\) since/)
    expect(logged).toContain('This PC no longer holds the network folder’s lease: its lock has gone')
    expect(logged).toContain('The lock couldn’t be read just now.')
  })

  it('hands the strict lease’s loss on after logging it, once per loss, and logs a throw from it (P9.50a)', async () => {
    const other: DataLease = { version: 1, pc: 'OFFICE-2', user: 'ben', since: T0.toISOString(), heartbeat: T0.toISOString() }
    const heard: Array<{ holder: DataLease | null; logged: string | undefined }> = []
    const h = harness({ kind: 'network', switches: ON, options: { onLost: (holder) => void heard.push({ holder, logged: h.log.lines.at(-1) }) } })
    await run(h)
    const { o } = h.strictHolds[0]
    o.onLost?.(other)
    o.onLost?.(null)
    expect(heard.map((x) => x.holder)).toEqual([other, null])
    expect(heard[0].logged).toMatch(/\[lease\].*This PC no longer holds the network folder’s lease: OFFICE-2 \(ben\) since/)
    expect(heard[1].logged).toContain('This PC no longer holds the network folder’s lease: its lock has gone')

    const throwing = harness({
      kind: 'network',
      switches: ON,
      options: {
        onLost: () => {
          throw new Error('the gate broke')
        }
      }
    })
    await run(throwing)
    expect(() => throwing.strictHolds[0].o.onLost?.(other)).not.toThrow()
    expect(throwing.log.lines.join('\n')).toContain('The network folder’s lease was lost, and closing the practice’s data for it failed.')
  })

  it('never hands a loss on for today’s lease', async () => {
    const heard: Array<DataLease | null> = []
    for (const setup of [{ kind: 'local' as const, switches: ON }, { kind: 'network' as const, switches: OFF }, { kind: 'local' as const, switches: OFF }]) {
      const h = harness({ ...setup, options: { onLost: (holder) => void heard.push(holder) } })
      await expect(run(h)).resolves.toMatchObject({ kind: 'today' })
      expect(h.strictHolds).toEqual([])
      expect(Object.keys(h.takeToday[0])).not.toContain('onLost')
    }
    expect(heard).toEqual([])
  })

  it('gives the strict lease back to be released at quit, as today’s is', async () => {
    const h = harness({ kind: 'network', switches: ON })
    const taken = await run(h)
    taken?.lease.release()
    expect(h.calls.at(-1)).toBe('release')
  })

  it('resolves null when Quit is chosen in the in-use window', async () => {
    const h = harness({ kind: 'network', switches: ON, quit: true })
    await expect(run(h)).resolves.toBeNull()
  })

  it('stops before any lease is taken when this PC has no key store', async () => {
    const h = harness({ kind: 'network', switches: ON, identity: { state: 'no_key_store' } })
    const message = await stopOf(h)
    expect(message).toContain('This PC has no key store')
    expect(leaseCalls(h.calls)).toEqual([])
  })

  it('stops before any lease is taken, with the reason it gave, when the identity is refused', async () => {
    const h = harness({
      kind: 'network',
      switches: ON,
      identity: { state: 'refused', reason: 'newer-version', message: '/pc/pc-identity.json was written by a newer version of the app; it has been left as it is.' }
    })
    const message = await stopOf(h)
    expect(message).toContain('/pc/pc-identity.json was written by a newer version of the app; it has been left as it is.')
    expect(leaseCalls(h.calls)).toEqual([])
  })
})

// ── Stops from the choices ───────────────────────────────────────────────────

describe('a stop from startupChoices', () => {
  /** This PC's folder in a scratch folder, with data-mode.json as `text`; the real readDataMode and appVersion reader. */
  function withModeFile(text: string, kind: DataRootKind): { h: Harness; file: string } {
    const folder = scratch()
    const file = join(folder, DATA_MODE_FILE)
    writeFileSync(file, text)
    const h = harness({
      kind,
      switches: ON,
      options: { pcFolder: { folder, warnings: [] } },
      deps: {
        readDataMode: (pcFolder, rootKind, env, packaged) => {
          h.calls.push('readDataMode')
          return readDataMode(pcFolder, rootKind, env, packaged)
        },
        modeFileAppVersion: readModeFileAppVersion
      }
    })
    return { h, file }
  }

  it.each(['local', 'network'] as const)('stops a mode file from a newer version on a %s root with its words, leaving it unchanged', async (kind) => {
    const text = '{ "version": 2, "mode": "relay" }'
    const { h, file } = withModeFile(text, kind)
    expect(await stopOf(h)).toBe(`${NEWER_VERSION_STOP} Install the newest version.`)
    expect(leaseCalls(h.calls)).toEqual([])
    expect(h.calls).not.toContain('loadPcIdentity')
    expect(readFileSync(file, 'utf8')).toBe(text)
  })

  it('stops a mode file naming way 3 with the version it names, leaving it unchanged', async () => {
    const text = '{ "version": 1, "mode": "cloud-folder", "appVersion": "7.1.0" }'
    const { h, file } = withModeFile(text, 'local')
    expect(await stopOf(h)).toBe(`${NEWER_VERSION_STOP} Install version 7.1.0 or later.`)
    expect(leaseCalls(h.calls)).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe(text)
    expect(h.lines).toContain('start-up stops before the data folder’s lease is taken (way-not-built)')
  })

  it('stops a mode file naming way 4 on a network root with the reading’s own words', async () => {
    const text = '{ "version": 1, "mode": "client", "appVersion": "7.1.0" }'
    const { h, file } = withModeFile(text, 'network')
    expect(await stopOf(h)).toContain('A PC that uses the host keeps no data of its own.')
    expect(leaseCalls(h.calls)).toEqual([])
    expect(readFileSync(file, 'utf8')).toBe(text)
  })

  it('takes today’s lease with the same file when the switch is off: the way isn’t read', async () => {
    const { h } = withModeFile('{ "version": 2 }', 'network')
    await run({ ...h, options: { ...h.options, switches: OFF } })
    expect(h.calls).toEqual(['startupChoices', 'takeDataFolderLease', 'holdLease'])
  })
})

// ── The facts ────────────────────────────────────────────────────────────────

describe('the facts startupChoices is given', () => {
  it('names the root, its kind, the switches and keep-open as step 2 passes them', async () => {
    const h = harness({ kind: 'network', switches: ON, options: { keepOpen: true } })
    await run(h)
    expect(h.facts).toEqual([
      { root: ROOTS.network, rootSource: 'pointer', rootKind: 'network', dataMode: derived('network'), modeFileAppVersion: undefined, switches: ON, keepOpen: true }
    ])
  })

  it('reads the mode file’s appVersion only for a reading that came from the file', async () => {
    const fromFile: DataModeReading = { state: 'ready', way: 3, mode: 'cloud-folder', source: 'file', file: '/pc/data-mode.json', warnings: [] }
    const h = harness({ kind: 'local', switches: ON, reading: fromFile, deps: { modeFileAppVersion: () => '7.2.0' } })
    expect(await stopOf(h)).toBe(`${NEWER_VERSION_STOP} Install version 7.2.0 or later.`)
    const derivedOnly = harness({ kind: 'local', switches: ON })
    await run(derivedOnly)
    expect(derivedOnly.calls).not.toContain('modeFileAppVersion')
  })

  it('says where the root came from without reading the pointer again', () => {
    const standard = join(APP_DATA, DATA_FOLDER_NAME)
    expect(dataRootSource('/tmp/run', APP_DATA, { AETERNA_DATA_DIR: '/tmp/run' }, false)).toBe('override')
    expect(dataRootSource(standard, APP_DATA, { AETERNA_DATA_DIR: '/tmp/run' }, true)).toBe('default')
    expect(dataRootSource(standard, APP_DATA, {}, false)).toBe('default')
    expect(dataRootSource('/mnt/nas/Practice', APP_DATA, {}, false)).toBe('pointer')
  })

  it('reads a mode file’s appVersion as written, and nothing from a file that isn’t one', () => {
    const folder = scratch()
    const file = join(folder, DATA_MODE_FILE)
    writeFileSync(file, '\uFEFF{ "version": 1, "mode": "host", "appVersion": "6.0.0" }')
    expect(readModeFileAppVersion(file)).toBe('6.0.0')
    writeFileSync(file, 'not json')
    expect(readModeFileAppVersion(file)).toBeUndefined()
    expect(readModeFileAppVersion(join(folder, 'missing.json'))).toBeUndefined()
  })
})

// ── Step 2 in src/main/index.ts ──────────────────────────────────────────────

describe('start-up step 2 in src/main/index.ts', () => {
  const file = join(ROOT, 'src', 'main', 'index.ts')
  const text = readFileSync(file, 'utf8')

  /** The body of `runner.run(2, 'Data folder', …)`. */
  function dataFolderStep(): ts.Block {
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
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
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) names.push(node.expression.text)
      ts.forEachChild(node, visit)
    }
    visit(body)
    return names
  }

  it('makes the one call into startup/data-folder.ts after the sync guard and dataPathsFor', () => {
    const calls = callsIn(dataFolderStep())
    expect(calls.filter((c) => c === 'takeStartupLease')).toHaveLength(1)
    expect(calls.indexOf('dataPathsFor')).toBeGreaterThan(calls.indexOf('runSyncGuard'))
    expect(calls.indexOf('takeStartupLease')).toBeGreaterThan(calls.indexOf('dataPathsFor'))
    // Today's lease is still made by the step itself, by computer name.
    expect(calls).toEqual(expect.arrayContaining(['readLease', 'holdLease', 'thisComputer', 'pcFolderFor']))
  })

  it('makes none of the choices itself', () => {
    for (const name of ['startupChoices', 'readDataMode', 'loadPcIdentity', 'takeDataFolderLease', 'takeNetworkFolderLease', 'holdStrictLease', 'watchLease']) {
      expect(text, name).not.toContain(name)
    }
    const body = dataFolderStep()
    expect(body.getText()).toContain('switches: SEVERAL_PCS')
    // No branch of the step's own turns on the switch, the root's kind, the way or the lease.
    const conditions: string[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node)) conditions.push((ts.isIfStatement(node) ? node.expression : node.condition).getText())
      ts.forEachChild(node, visit)
    }
    visit(body)
    expect(conditions.filter((c) => /networkFolders|\.kind\b|dataMode|lease|strict/i.test(c))).toEqual([])
  })

  it('hands the strict lease’s loss to the lease gate (P9.50a)', () => {
    const lease = dataFolderStep()
      .statements.flatMap((s) => (ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []))
      .find((d) => ts.isIdentifier(d.name) && d.name.text === 'taken')
    const call = lease?.initializer && ts.isAwaitExpression(lease.initializer) ? lease.initializer.expression : undefined
    if (!call || !ts.isCallExpression(call) || !ts.isObjectLiteralExpression(call.arguments[0])) throw new Error('Step 2’s call to takeStartupLease was not found.')
    const onLost = call.arguments[0].properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'onLost')
    expect(onLost?.getText()).toBe('onLost: (holder) => leaseGuard?.gate.lost(holder)')
  })
})
