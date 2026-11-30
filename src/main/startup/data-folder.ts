/**
 * Start-up step 2's lease, as start-up's choices make it (07 §57.3, §58.2;
 * OD-101, OD-106).
 *
 * `takeStartupLease` is step 2's one call after the sync guard and
 * `dataPathsFor` (src/main/index.ts). It gathers the facts, asks
 * `startupChoices` (startup/mode.ts) once, and takes the lease it chose:
 *
 *   networkFolders  Root     The way is read  The lease
 *   off             any      no               today's: takeDataFolderLease with step 2's readLease and holdLease
 *   on              local    yes              today's, the same
 *   on              network  yes              way 2's strict lease: this PC's identity, then takeNetworkFolderLease
 *
 * With the switch on, this PC's folder (pcFolderFor, its warning logged)
 * gives the data-mode reading (readDataMode, P9.41) and, for a network root,
 * this PC's identity (loadPcIdentity with osKeyProtector(), P9.42). The
 * strict lease (app/lease.ts, P9.43 and P9.44) is held as `{ pcId, pc, user }`,
 * and while another PC holds the folder the in-use window watches its lock
 * by its counter (P6.3c): Checking… while it hasn't moved, Take over only for
 * a silent one, and Quit ending start-up as today. Its `onLost` is logged
 * and then handed to the caller's `onLost` (the lease gate's `lost`, which
 * closes the data: app/lease-gate.ts, P9.50), and it is released at quit as
 * today's lease is.
 *
 * Start-up stops through the error window, before any lease is taken, when
 * the choices stop (a mode file from a newer version, or one naming way 3 or
 * 4) or when no identity can be had (no key store, or a refusal): the reason
 * is the message, and data-mode.json is never written here.
 *
 * Today's lease is made by step 2 itself (by computer name, which it has);
 * the strict lease's holder is known only once the identity is loaded here,
 * so its hold and its watch are made here too.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA_FOLDER_NAME } from '@shared/product'
import type { SeveralPcsSwitches } from '@shared/several-pcs'
import { readDataMode, type DataModeReading } from '../app/data-mode'
import { osKeyProtector } from '../app/key-store'
import {
  describeLease,
  holdStrictLease,
  watchLease,
  type DataLease,
  type HeldLease,
  type HeldStrictLease,
  type HoldStrictLeaseOptions,
  type LeaseHolder,
  type LeaseReading,
  type LeaseWatch,
  type StrictLeaseHolder,
  type WatchLeaseOptions
} from '../app/lease'
import type { Logger } from '../app/logger'
import { dataDirOverride, type DataPaths, type DataRootKind } from '../app/paths'
import type { PcFolder } from '../app/pc-folder'
import { loadPcIdentity, type PcIdentity, type PcIdentityResult } from '../app/pc-identity'
import { PlainError } from '../app/plain-error'
import { takeDataFolderLease, takeNetworkFolderLease, type InUseWindowFiles, type TakeLeaseOptions, type TakeNetworkLeaseOptions } from './in-use-window'
import { isStartupStop, startupChoices, type DataRootSource, type StartupChoices, type StartupDecision, type StartupFacts } from './mode'

type Env = Record<string, string | undefined>

/** What step 2 does with the folder, each replaceable by a fake in tests. */
export interface DataFolderDeps {
  readDataMode: (pcFolder: string, rootKind: DataRootKind, env: Env, packaged: boolean) => DataModeReading
  /** The data-mode file's `appVersion` as written, or undefined; read only for a reading that came from the file. */
  modeFileAppVersion: (file: string) => unknown
  startupChoices: (facts: StartupFacts) => StartupDecision
  /** This PC's identity in its folder, sealed by the OS key store. */
  loadPcIdentity: (pcFolder: string, now: Date) => PcIdentityResult
  takeDataFolderLease: (o: TakeLeaseOptions) => Promise<HeldLease | null>
  takeNetworkFolderLease: (o: TakeNetworkLeaseOptions) => Promise<HeldStrictLease | null>
  holdStrictLease: (root: string, o: HoldStrictLeaseOptions) => Promise<HeldStrictLease>
  watchLease: (root: string, o: WatchLeaseOptions) => LeaseWatch
}

/** The data-mode file's `appVersion`, read again only to name the version to install (P9.48); undefined when there is none or the file can't be read. */
export function readModeFileAppVersion(file: string): unknown {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>).appVersion : undefined
  } catch {
    return undefined
  }
}

export const DATA_FOLDER_DEPS: DataFolderDeps = {
  readDataMode,
  modeFileAppVersion: readModeFileAppVersion,
  startupChoices,
  loadPcIdentity: (pcFolder, now) => loadPcIdentity(pcFolder, osKeyProtector(), now),
  takeDataFolderLease,
  takeNetworkFolderLease,
  holdStrictLease,
  watchLease
}

export interface StartupLeaseOptions {
  /** The data folder as dataPathsFor made it: its root and its kind. */
  paths: Pick<DataPaths, 'root' | 'kind'>
  /** The OS's application-data folder (app.getPath('appData')). */
  appData: string
  env: Env
  /** True in an installed copy (installedCopy). */
  packaged: boolean
  /** This PC's folder, as pcFolderFor gave it to dataPathsFor. */
  pcFolder: PcFolder
  switches: SeveralPcsSwitches
  /** True when `keep-open` is in the data folder. */
  keepOpen: boolean
  /** This computer's name and the person (thisComputer). */
  self: LeaseHolder
  now: () => Date
  /** Today's lease on the data folder, by computer name, as step 2 makes it: readLease and holdLease. */
  today: {
    read: () => LeaseReading
    hold: (confirmTakeOver: (reading: LeaseReading) => boolean) => Promise<HeldLease>
  }
  window: InUseWindowFiles
  log: Logger
  /** A line for the start-up log. */
  line: (message: string) => void
  /**
   * Hears the strict lease's loss, once per loss, after it is logged, with
   * whoever has the folder now (null when that can't be said). Today's lease
   * never calls it; a throw from it is logged and changes nothing about the lease.
   */
  onLost?: (holder: DataLease | null) => void
}

/** The lease step 2 holds, with the choices it was taken by (for the later steps, P9.50 onward). */
export type StartupLeaseHeld =
  | { kind: 'today'; lease: HeldLease; choices: StartupChoices }
  | { kind: 'strict'; lease: HeldStrictLease; choices: StartupChoices; identity: PcIdentity }

/**
 * Where the root came from, as resolveDataRoot chose it: AETERNA_DATA_DIR in
 * a copy run from source, else the pointer, else the standard folder. A
 * pointer that names the standard folder counts as the standard folder; the
 * pointer is not read again.
 */
export function dataRootSource(root: string, appData: string, env: Env, packaged: boolean): DataRootSource {
  if (dataDirOverride(env, packaged)) return 'override'
  return root === join(appData, DATA_FOLDER_NAME) ? 'default' : 'pointer'
}

const NEEDS_IDENTITY = 'A shared network folder is used by one PC at a time, and each PC needs an identity of its own for that.'

/** This PC's identity, or the stop when there is none: no key store, or a refusal with its reason. */
function identityOrStop(result: PcIdentityResult): PcIdentity {
  if (result.state === 'ready') return result.identity
  if (result.state === 'no_key_store') {
    throw new PlainError(`${NEEDS_IDENTITY} This PC has no key store to keep one in, so the folder can’t be opened here. Nothing has been changed.`)
  }
  const reason = /[.!?]$/.test(result.message) ? result.message : `${result.message}.`
  throw new PlainError(`${NEEDS_IDENTITY} This PC’s identity couldn’t be loaded or made: ${reason} The folder hasn’t been opened.`)
}

/** What the log says when the strict lease is found lost. */
function lostMessage(holder: DataLease | null): string {
  return holder
    ? `This PC no longer holds the network folder’s lease: ${describeLease(holder)} has the folder now.`
    : 'This PC no longer holds the network folder’s lease: its lock has gone, can’t be read, or the folder is out of reach.'
}

/**
 * Step 2's lease, as start-up's choices make it: today's, or a network
 * folder's strict lease. Resolves null when Quit was chosen in the in-use
 * window; throws a PlainError for a stop, before any lease is taken.
 */
export async function takeStartupLease(o: StartupLeaseOptions, deps: DataFolderDeps = DATA_FOLDER_DEPS): Promise<StartupLeaseHeld | null> {
  const root = o.paths.root
  const warn = (message: string): void => {
    o.line(message)
    o.log.warn(message)
  }

  // The way is read only with the switch on, from this PC's folder; off, today's choices need no reading.
  let dataMode: DataModeReading | null = null
  let modeFileAppVersion: unknown
  if (o.switches.networkFolders) {
    for (const message of o.pcFolder.warnings) warn(message)
    dataMode = deps.readDataMode(o.pcFolder.folder, o.paths.kind, o.env, o.packaged)
    if (dataMode.state === 'ready' && dataMode.source === 'file') modeFileAppVersion = deps.modeFileAppVersion(dataMode.file)
  }

  const decision = deps.startupChoices({
    root,
    rootSource: dataRootSource(root, o.appData, o.env, o.packaged),
    rootKind: o.paths.kind,
    dataMode,
    modeFileAppVersion,
    switches: o.switches,
    keepOpen: o.keepOpen
  })
  for (const message of decision.warnings) warn(message)
  if (isStartupStop(decision)) {
    o.line(`start-up stops before the data folder’s lease is taken (${decision.stop})`)
    throw new PlainError(decision.message)
  }

  if (decision.dataFolder.lease === 'today') {
    const lease = await deps.takeDataFolderLease({ read: o.today.read, hold: o.today.hold, now: o.now, window: o.window, log: o.log.child('lease'), line: o.line })
    return lease ? { kind: 'today', lease, choices: decision } : null
  }

  // Way 2: this PC's identity names the lease; without one, start-up stops before the folder is touched.
  o.line(`a shared network folder, one PC at a time: this PC’s folder is ${o.pcFolder.folder}`)
  const loaded = deps.loadPcIdentity(o.pcFolder.folder, o.now())
  const identity = identityOrStop(loaded)
  if (loaded.state === 'ready' && loaded.created) {
    o.line(loaded.replaced ? `this PC’s identity was made again (${loaded.replaced}); the earlier file was set aside as ${loaded.setAsideAs ?? 'a copy'}` : 'this PC’s identity was made')
  }
  o.line(`this PC’s identity: ${identity.id}`)

  const self: StrictLeaseHolder = { pcId: identity.id, pc: o.self.pc, user: o.self.user }
  const leaseLog = o.log.child('lease')
  const lease = await deps.takeNetworkFolderLease({
    hold: (stale, confirmTakeOver) =>
      deps.holdStrictLease(root, {
        self,
        now: o.now,
        stale,
        confirmTakeOver,
        onLost: (holder) => {
          leaseLog.warn(lostMessage(holder))
          try {
            o.onLost?.(holder)
          } catch (err) {
            leaseLog.error('The network folder’s lease was lost, and closing the practice’s data for it failed.', err)
          }
        },
        onProblem: (message, err) => leaseLog.warn(message, err)
      }),
    watch: (onChange) => deps.watchLease(root, { self, onChange }),
    now: o.now,
    window: o.window,
    log: leaseLog,
    line: o.line
  })
  return lease ? { kind: 'strict', lease, choices: decision, identity } : null
}
